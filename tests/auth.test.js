const assert = require("node:assert/strict");
const { after, before, beforeEach, test } = require("node:test");
const bcrypt = require("bcryptjs");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const mongoose = require("mongoose");
process.env.NODE_ENV = "test";
const User = require("../models/User");
const GameHistory = require("../models/GameHistory");
const PasswordReset = require("../models/PasswordReset");

const appOrigin = "http://127.0.0.1:8765";
const sessionSecret = "test-session-secret-with-at-least-32-characters";
let mongo;
let server;
let testApp;
let vercelApp;
let createApp;
let vercelResponsePromise;
let lastResetEmail;

function agent() {
  return request.agent(server);
}

function post(client, route, body) {
  return client.post(route).set("Origin", appOrigin).send(body);
}

async function register(client, email, password = "correct horse battery") {
  const response = await post(client, "/auth/register", {
    fullName: "Photo Flyer",
    email,
    password,
    confirmPassword: password
  });
  assert.equal(response.status, 201, response.text);
  return response.body.user;
}

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const mongoUri = mongo.getUri("photo-fly-tests");
  process.env.MONGODB_URI = mongoUri;
  process.env.SESSION_SECRET = sessionSecret;
  process.env.BASE_URL = appOrigin;
  process.env.VERCEL_URL = "fly-game-preview.vercel.app";
  process.env.ADMIN_EMAILS = "owner@example.test";
  vercelApp = require("../server");
  createApp = vercelApp.createApp;
  vercelResponsePromise = request(vercelApp).get("/auth/me").then(response => response);
  await mongoose.connection.asPromise();
  await Promise.all([User.init(), GameHistory.init(), PasswordReset.init()]);
  lastResetEmail = null;
  testApp = createApp({
    mongoUri,
    sessionSecret,
    baseUrl: appOrigin,
    adminEmails: "owner@example.test",
    sendResetEmail: async message => {
      lastResetEmail = message;
    }
  });
  server = testApp.listen(0, "127.0.0.1");
});

after(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  await mongoose.disconnect();
  if (mongo) await mongo.stop();
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    GameHistory.deleteMany({}),
    PasswordReset.deleteMany({})
  ]);
  lastResetEmail = null;
});

test("registration stores a bcrypt hash and rejects duplicate normalized emails", async () => {
  const invalid = await post(agent(), "/auth/register", {
    fullName: "",
    email: "not-an-email",
    password: "short",
    confirmPassword: "different"
  });
  assert.equal(invalid.status, 400);

  const first = agent();
  const user = await register(first, "Flyer@Example.test");
  assert.equal(user.email, "flyer@example.test");
  assert.equal("passwordHash" in user, false);

  const storedUser = await User.findOne({ email: user.email }).select("+passwordHash");
  assert.notEqual(storedUser.passwordHash, "correct horse battery");
  assert.equal(await bcrypt.compare("correct horse battery", storedUser.passwordHash), true);

  const duplicate = await post(agent(), "/auth/register", {
    fullName: "Another Flyer",
    email: "FLYER@example.test",
    password: "correct horse battery",
    confirmPassword: "correct horse battery"
  });
  assert.equal(duplicate.status, 409);
});

test("the login page is public but the game script requires an authenticated session", async () => {
  const page = await request(server).get("/");
  assert.equal(page.status, 200);
  assert.match(page.text, /Create account/);
  assert.doesNotMatch(page.text, /Continue with Google/);
  assert.equal((await request(server).get("/game.js")).status, 401);

  const client = agent();
  await register(client, "game-access@example.test");
  assert.equal((await client.get("/game.js")).status, 200);
});

test("the default background soundtrack is served from its public URL", async () => {
  const response = await request(server).get("/audio/bg-music.mp3");
  assert.equal(response.status, 200, response.text);
  assert.match(response.headers["content-type"], /^audio\/mpeg/);
});

test("the default character image is served from its public URL", async () => {
  const response = await request(server).get("/images/default-player.webp");
  assert.equal(response.status, 200, response.text);
  assert.match(response.headers["content-type"], /^image\/webp/);
});

test("the game-over soundtrack is served from its public URL", async () => {
  const availability = await request(server).head("/game-over-dialogue.mp3");
  assert.equal(availability.status, 200);
  const response = await request(server).get("/game-over-dialogue.mp3");
  assert.equal(response.status, 200, response.text);
  assert.match(response.headers["content-type"], /^audio\/mpeg/);
});

test("the Vercel app initializes before MongoDB connects", async () => {
  const response = await vercelResponsePromise;
  assert.equal(response.status, 200);
  assert.equal(response.body.user, null);
});

test("registration accepts the deployment origin but rejects unrelated origins", async () => {
  const deploymentOrigin = await request(vercelApp)
    .post("/auth/register")
    .set("Origin", `https://${process.env.VERCEL_URL}`)
    .send({});
  assert.equal(deploymentOrigin.status, 400);
  assert.match(deploymentOrigin.body.error, /full name/);

  const unrelatedOrigin = await request(vercelApp)
    .post("/auth/register")
    .set("Origin", "https://unrelated.example")
    .send({});
  assert.equal(unrelatedOrigin.status, 403);
  assert.match(unrelatedOrigin.body.error, /same-origin request/);
});

test("login rejects incorrect passwords, preserves sessions, and logout clears them", async () => {
  await register(agent(), "login@example.test");
  const client = agent();

  const incorrect = await post(client, "/auth/login", {
    email: "login@example.test",
    password: "incorrect password"
  });
  assert.equal(incorrect.status, 401);
  assert.match(incorrect.body.error, /Email or password is incorrect/);

  const login = await post(client, "/auth/login", {
    email: "LOGIN@example.test",
    password: "correct horse battery"
  });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.fullName, "Photo Flyer");
  assert.equal("passwordHash" in login.body.user, false);
  assert.equal((await client.get("/auth/me")).body.user.email, "login@example.test");

  const logout = await post(client, "/auth/logout", {});
  assert.equal(logout.status, 200);
  assert.equal((await client.get("/auth/me")).body.user, null);
  assert.equal((await client.get("/api/games")).status, 401);
});

test("scores and history belong to the authenticated user, not a supplied user ID", async () => {
  const firstClient = agent();
  const firstUser = await register(firstClient, "first@example.test");
  const secondClient = agent();
  await register(secondClient, "second@example.test");

  const saved = await post(firstClient, "/api/games", { score: 9, userId: "not-the-session-user" });
  assert.equal(saved.status, 201, saved.text);
  assert.equal(saved.body.user.highestScore, 9);
  assert.equal(saved.body.user.totalGamesPlayed, 1);
  assert.deepEqual((await firstClient.get("/api/games")).body.games.map(game => game.score), [9]);
  assert.deepEqual((await secondClient.get("/api/games")).body.games, []);
});

test("admin routes deny anonymous and ordinary users and never return password hashes", async () => {
  assert.equal((await request(server).get("/admin")).status, 401);
  const playerClient = agent();
  await register(playerClient, "player@example.test");
  assert.equal((await playerClient.get("/admin")).status, 403);
  assert.equal((await playerClient.get("/admin.js")).status, 403);

  const adminClient = agent();
  await register(adminClient, "owner@example.test");
  const response = await adminClient.get("/api/admin/summary");
  assert.equal(response.status, 200);
  assert.equal(response.body.totalUsers, 2);
  assert.equal(response.body.users.some(user => user.email === "owner@example.test"), true);
  assert.equal(JSON.stringify(response.body).includes("passwordHash"), false);
  assert.equal((await adminClient.get("/admin")).status, 200);
});

test("password reset emails a one-time token, expires sessions, and accepts the new password", async () => {
  const originalSession = agent();
  await register(originalSession, "reset@example.test");

  const requested = await post(agent(), "/auth/forgot-password", { email: "reset@example.test" });
  assert.equal(requested.status, 202);
  assert.match(requested.body.message, /If an account exists/);
  assert.ok(lastResetEmail);

  const token = new URL(lastResetEmail.resetUrl).searchParams.get("resetToken");
  const savedReset = await PasswordReset.findOne({ userId: (await User.findOne({ email: "reset@example.test" })).id });
  assert.ok(token);
  assert.notEqual(savedReset.tokenHash, token);

  const reset = await post(agent(), "/auth/reset-password", {
    token,
    password: "a brand new password",
    confirmPassword: "a brand new password"
  });
  assert.equal(reset.status, 200, reset.text);
  assert.equal((await originalSession.get("/auth/me")).body.user, null);
  assert.equal((await post(agent(), "/auth/login", {
    email: "reset@example.test",
    password: "correct horse battery"
  })).status, 401);
  assert.equal((await post(agent(), "/auth/login", {
    email: "reset@example.test",
    password: "a brand new password"
  })).status, 200);

  const reused = await post(agent(), "/auth/reset-password", {
    token,
    password: "another new password",
    confirmPassword: "another new password"
  });
  assert.equal(reused.status, 400);
});
