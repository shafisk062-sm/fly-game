require("dotenv").config();

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const session = require("express-session");
const MongoStore = require("connect-mongo");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const nodemailer = require("nodemailer");
const { rateLimit } = require("express-rate-limit");
const User = require("./models/User");
const GameHistory = require("./models/GameHistory");
const PasswordReset = require("./models/PasswordReset");

const port = Number(process.env.PORT) || 8765;
const host = process.env.HOST || "0.0.0.0";
const baseUrl = process.env.BASE_URL || (process.env.VERCEL_URL
  ? `https://${process.env.VERCEL_URL}`
  : `http://127.0.0.1:${port}`);
const production = process.env.NODE_ENV === "production";
const passwordResetLifetimeMs = 60 * 60 * 1000;
const passwordCost = 12;
const sessionLifetimeMs = 14 * 24 * 60 * 60 * 1000;
const publicUserFields = "email fullName highestScore totalGamesPlayed createdAt +authVersion";
const dummyPasswordHash = bcrypt.hashSync("invalid-account-password", passwordCost);

function isEmailConfigured(env = process.env) {
  return ["MAIL_HOST", "MAIL_PORT", "MAIL_USER", "MAIL_PASSWORD", "MAIL_FROM"]
    .some(name => Boolean(env[name]));
}

function validateConfiguration(env = process.env) {
  const required = ["MONGODB_URI", "SESSION_SECRET"];
  const missing = required.filter(name => !env[name] || env[name].startsWith("replace-with"));
  if (missing.length) {
    throw new Error(`Missing configuration: ${missing.join(", ")}. Copy .env.example to .env and set these values.`);
  }
  if (Buffer.byteLength(env.SESSION_SECRET) < 32) {
    throw new Error("SESSION_SECRET must contain at least 32 characters.");
  }

  const appBaseUrl = new URL(env.BASE_URL || (env.VERCEL_URL
    ? `https://${env.VERCEL_URL}`
    : `http://127.0.0.1:${Number(env.PORT) || 8765}`));
  if (!["http:", "https:"].includes(appBaseUrl.protocol)) {
    throw new Error("BASE_URL must use HTTP or HTTPS.");
  }

  if (isEmailConfigured(env)) {
    const mailRequired = ["MAIL_HOST", "MAIL_PORT", "MAIL_USER", "MAIL_PASSWORD", "MAIL_FROM"];
    const missingMail = mailRequired.filter(name => !env[name] || env[name].startsWith("replace-with"));
    if (missingMail.length) {
      throw new Error(`Incomplete password-reset email configuration: ${missingMail.join(", ")}.`);
    }
    if (!Number.isInteger(Number(env.MAIL_PORT)) || Number(env.MAIL_PORT) < 1 || Number(env.MAIL_PORT) > 65535) {
      throw new Error("MAIL_PORT must be a valid TCP port.");
    }
    if (env.MAIL_SECURE && !["true", "false"].includes(env.MAIL_SECURE.toLowerCase())) {
      throw new Error("MAIL_SECURE must be true or false.");
    }
  }
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

let databaseConnection;
let databaseInitialization;

async function ensureDatabaseReady(uri) {
  if (mongoose.connection.readyState === 0) {
    databaseConnection = null;
    databaseInitialization = null;
  }

  if (mongoose.connection.readyState !== 1) {
    if (!databaseConnection) {
      databaseConnection = mongoose.connect(uri).catch(error => {
        databaseConnection = null;
        throw error;
      });
    }
    await databaseConnection;
  }

  if (!databaseInitialization) {
    databaseInitialization = Promise.all([User.init(), GameHistory.init(), PasswordReset.init()]).catch(error => {
      databaseInitialization = null;
      throw error;
    });
  }
  await databaseInitialization;
}

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function isValidEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function validatePassword(password) {
  if (typeof password !== "string" || password.length < 8) {
    return "Password must be at least 8 characters long.";
  }
  if (Buffer.byteLength(password, "utf8") > 72) {
    return "Password must be no more than 72 bytes.";
  }
  return null;
}

function validateCredentials(emailValue, password) {
  const email = normalizeEmail(emailValue);
  if (!isValidEmail(email)) return { error: "Enter a valid email address." };
  const passwordError = validatePassword(password);
  if (passwordError) return { error: passwordError };
  return { email };
}

function createMailer(env) {
  if (!isEmailConfigured(env)) return null;
  return nodemailer.createTransport({
    host: env.MAIL_HOST,
    port: Number(env.MAIL_PORT),
    secure: (env.MAIL_SECURE || (Number(env.MAIL_PORT) === 465 ? "true" : "false")).toLowerCase() === "true",
    auth: { user: env.MAIL_USER, pass: env.MAIL_PASSWORD }
  });
}

function hashResetToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function publicUser(user, adminEmails) {
  return {
    email: user.email,
    fullName: user.fullName,
    highestScore: user.highestScore,
    totalGamesPlayed: user.totalGamesPlayed,
    createdAt: user.createdAt,
    isAdmin: adminEmails.has(user.email)
  };
}

function createApp(options = {}) {
  const app = express();
  const mongoUri = options.mongoUri || process.env.MONGODB_URI;
  const sessionSecret = options.sessionSecret || process.env.SESSION_SECRET;
  const appBaseUrl = options.baseUrl || process.env.BASE_URL || baseUrl;
  const appOrigin = new URL(appBaseUrl).origin;
  const allowedOrigins = new Set([appOrigin]);
  const deploymentUrl = options.vercelUrl || process.env.VERCEL_URL;
  if (deploymentUrl) allowedOrigins.add(new URL(`https://${deploymentUrl}`).origin);
  const adminEmails = new Set(
    (options.adminEmails || process.env.ADMIN_EMAILS || "")
      .split(",")
      .map(email => email.trim().toLowerCase())
      .filter(Boolean)
  );
  const mailer = options.sendResetEmail
    ? null
    : (options.mailer || createMailer(options.env || process.env));
  const sendResetEmail = options.sendResetEmail || (mailer && (async ({ user, resetUrl }) => {
    await mailer.sendMail({
      from: (options.env || process.env).MAIL_FROM,
      to: user.email,
      subject: "Reset your Photo Fly Challenge password",
      text: `Hello ${user.fullName},\n\nUse this link within 1 hour to reset your Photo Fly Challenge password:\n${resetUrl}\n\nIf you did not request this, you can ignore this message.`
    });
  }));

  if (!mongoUri) throw new Error("MONGODB_URI is required to create the application.");
  if (!sessionSecret || Buffer.byteLength(sessionSecret) < 32) {
    throw new Error("SESSION_SECRET must contain at least 32 characters.");
  }
  const mongoClientPromise = ensureDatabaseReady(mongoUri)
    .then(() => mongoose.connection.getClient());
  if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(express.json({ limit: "10kb" }));
  app.use(asyncRoute(async (req, res, next) => {
    await mongoClientPromise;
    next();
  }));
  app.use(session({
    name: "photoFly.sid",
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    store: MongoStore.create({
      clientPromise: mongoClientPromise,
      collectionName: "sessions",
      ttl: sessionLifetimeMs / 1000
    }),
    cookie: {
      httpOnly: true,
      secure: production,
      sameSite: "lax",
      maxAge: sessionLifetimeMs
    }
  }));

  function requireSameOrigin(req, res, next) {
    const origin = req.get("origin");
    if (!origin) return res.status(403).json({ error: "A same-origin request is required." });
    try {
      if (!allowedOrigins.has(new URL(origin).origin)) {
        return res.status(403).json({ error: "A same-origin request is required." });
      }
    } catch {
      return res.status(403).json({ error: "A valid request origin is required." });
    }
    next();
  }

  async function getSessionUser(req) {
    const userId = req.session && req.session.userId;
    if (!userId) return null;
    const user = await User.findById(userId).select(publicUserFields);
    if (!user || user.authVersion !== req.session.authVersion) return null;
    return user;
  }

  const requireAuthenticatedUser = asyncRoute(async (req, res, next) => {
    const user = await getSessionUser(req);
    if (!user) return res.status(401).json({ error: "Sign in to continue." });
    req.user = user;
    next();
  });

  const requireAdminUser = asyncRoute(async (req, res, next) => {
    const user = await getSessionUser(req);
    if (!user) return res.status(401).json({ error: "Sign in with an authorized admin account." });
    if (!adminEmails.has(user.email)) return res.status(403).json({ error: "Admin access is required." });
    req.user = user;
    next();
  });

  function createAuthRateLimit() {
    return rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 10,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      message: { error: "Too many attempts. Please wait a while and try again." }
    });
  }

  async function establishSession(req, user) {
    await new Promise((resolve, reject) => {
      req.session.regenerate(error => error ? reject(error) : resolve());
    });
    req.session.userId = user.id;
    req.session.authVersion = user.authVersion;
    await new Promise((resolve, reject) => {
      req.session.save(error => error ? reject(error) : resolve());
    });
  }

  function toPublicUser(user) {
    return publicUser(user, adminEmails);
  }

  const publicFiles = {
    "/styles.css": "public/styles.css",
    "/admin.css": "public/admin.css",
    "/auth.js": "public/auth.js",
    "/audio/bg-music.mp3": "public/audio/bg-music.mp3",
    "/images/default-player.webp": "public/images/default-player.webp",
    "/default-soundtrack.mp3": "public/default-soundtrack.mp3",
    "/game-over-dialogue.mp3": "public/game-over-dialogue.mp3"
  };

  app.get("/favicon.ico", (req, res) => res.sendStatus(204));
  app.get(["/", "/index.html"], (req, res) => res.sendFile(path.join(__dirname, "public/index.html")));
  for (const [route, filename] of Object.entries(publicFiles)) {
    app.get(route, (req, res) => {
      const filePath = path.join(__dirname, filename);
      if (!fs.existsSync(filePath)) return res.sendStatus(404);
      res.sendFile(filePath);
    });
  }
  app.get("/game.js", requireAuthenticatedUser, (req, res) => {
    res.sendFile(path.join(__dirname, "game.js"));
  });

  app.get("/auth/me", asyncRoute(async (req, res) => {
    const user = await getSessionUser(req);
    res.set("Cache-Control", "no-store").json({ user: user ? toPublicUser(user) : null });
  }));

  app.post("/auth/register", requireSameOrigin, createAuthRateLimit(), asyncRoute(async (req, res) => {
    const fullName = typeof req.body.fullName === "string" ? req.body.fullName.trim() : "";
    if (!fullName || fullName.length > 120) {
      return res.status(400).json({ error: "Enter your full name (up to 120 characters)." });
    }
    const credentials = validateCredentials(req.body.email, req.body.password);
    if (credentials.error) return res.status(400).json({ error: credentials.error });
    if (req.body.confirmPassword !== req.body.password) {
      return res.status(400).json({ error: "Passwords do not match." });
    }

    try {
      const user = await User.create({
        fullName,
        email: credentials.email,
        passwordHash: await bcrypt.hash(req.body.password, passwordCost)
      });
      await establishSession(req, user);
      res.status(201).json({ user: toPublicUser(user) });
    } catch (error) {
      if (error && error.code === 11000) {
        return res.status(409).json({ error: "An account with that email already exists." });
      }
      throw error;
    }
  }));

  app.post("/auth/login", requireSameOrigin, createAuthRateLimit(), asyncRoute(async (req, res) => {
    const email = normalizeEmail(req.body.email);
    const password = req.body.password;
    if (!isValidEmail(email) || typeof password !== "string" || password.length > 256) {
      return res.status(401).json({ error: "Email or password is incorrect." });
    }
    const user = await User.findOne({ email }).select("+passwordHash +authVersion");
    const passwordMatches = await bcrypt.compare(password, user ? user.passwordHash : dummyPasswordHash);
    if (!user || !passwordMatches) {
      return res.status(401).json({ error: "Email or password is incorrect." });
    }
    await establishSession(req, user);
    res.set("Cache-Control", "no-store").json({ user: toPublicUser(user) });
  }));

  app.post("/auth/forgot-password", requireSameOrigin, createAuthRateLimit(), asyncRoute(async (req, res) => {
    if (!sendResetEmail) {
      return res.status(503).json({ error: "Password reset email is not configured. Contact the site administrator." });
    }
    const email = normalizeEmail(req.body.email);
    if (!isValidEmail(email)) return res.status(400).json({ error: "Enter a valid email address." });

    const user = await User.findOne({ email }).select("email fullName");
    if (user) {
      await PasswordReset.deleteMany({ userId: user.id });
      const token = crypto.randomBytes(32).toString("hex");
      await PasswordReset.create({
        userId: user.id,
        tokenHash: hashResetToken(token),
        expiresAt: new Date(Date.now() + passwordResetLifetimeMs)
      });
      const resetUrl = new URL("/", appBaseUrl);
      resetUrl.searchParams.set("resetToken", token);
      try {
        await sendResetEmail({ user, resetUrl: resetUrl.toString() });
      } catch (error) {
        await PasswordReset.deleteOne({ tokenHash: hashResetToken(token) });
        throw error;
      }
    }
    res.status(202).json({
      message: "If an account exists for that email, password reset instructions will be sent."
    });
  }));

  app.post("/auth/reset-password", requireSameOrigin, createAuthRateLimit(), asyncRoute(async (req, res) => {
    const token = typeof req.body.token === "string" ? req.body.token : "";
    const passwordError = validatePassword(req.body.password);
    if (passwordError) return res.status(400).json({ error: passwordError });
    if (req.body.confirmPassword !== req.body.password) {
      return res.status(400).json({ error: "Passwords do not match." });
    }
    if (!/^[a-f0-9]{64}$/i.test(token)) {
      return res.status(400).json({ error: "This password reset link is invalid or expired." });
    }

    const reset = await PasswordReset.findOneAndDelete({
      tokenHash: hashResetToken(token),
      expiresAt: { $gt: new Date() }
    });
    if (!reset) return res.status(400).json({ error: "This password reset link is invalid or expired." });
    const result = await User.updateOne(
      { _id: reset.userId },
      { $set: { passwordHash: await bcrypt.hash(req.body.password, passwordCost) }, $inc: { authVersion: 1 } }
    );
    if (!result.matchedCount) return res.status(400).json({ error: "This password reset link is invalid or expired." });
    await PasswordReset.deleteMany({ userId: reset.userId });
    res.json({ message: "Your password has been reset. Sign in with your new password." });
  }));

  app.post("/auth/logout", requireSameOrigin, asyncRoute(async (req, res) => {
    if (req.session) {
      await new Promise((resolve, reject) => {
        req.session.destroy(error => error ? reject(error) : resolve());
      });
    }
    res.clearCookie("photoFly.sid", {
      httpOnly: true,
      secure: production,
      sameSite: "lax",
      path: "/"
    });
    res.json({ user: null });
  }));

  app.post("/api/games", requireSameOrigin, requireAuthenticatedUser, asyncRoute(async (req, res) => {
    const score = req.body && req.body.score;
    if (!Number.isSafeInteger(score) || score < 0 || score > 1000000) {
      return res.status(400).json({ error: "Score must be a whole number between 0 and 1,000,000." });
    }

    const mongoSession = await mongoose.startSession();
    let user;
    let game;
    try {
      await mongoSession.withTransaction(async () => {
        user = await User.findByIdAndUpdate(
          req.user.id,
          { $inc: { totalGamesPlayed: 1 }, $max: { highestScore: score } },
          { new: true, runValidators: true, session: mongoSession }
        ).select(publicUserFields);
        if (!user) throw new Error("The signed-in user no longer exists.");
        const savedGames = await GameHistory.create([{ userId: user.id, score }], { session: mongoSession });
        game = savedGames[0];
      });
    } finally {
      await mongoSession.endSession();
    }

    res.status(201).json({
      user: toPublicUser(user),
      game: { score: game.score, playedAt: game.playedAt }
    });
  }));

  app.get("/api/games", requireAuthenticatedUser, asyncRoute(async (req, res) => {
    const games = await GameHistory.find({ userId: req.user.id })
      .sort({ playedAt: -1 })
      .limit(10)
      .select("score playedAt")
      .lean();
    res.json({ games });
  }));

  app.get("/admin", requireAdminUser, (req, res) => {
    res.sendFile(path.join(__dirname, "admin.html"));
  });

  app.get("/admin.js", requireAdminUser, (req, res) => {
    res.sendFile(path.join(__dirname, "admin.js"));
  });

  app.get("/api/admin/summary", requireAdminUser, asyncRoute(async (req, res) => {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
    const [users, totalUsers, totalGames] = await Promise.all([
      User.find({})
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * pageSize)
        .limit(pageSize)
        .select("email fullName highestScore totalGamesPlayed createdAt")
        .lean(),
      User.countDocuments(),
      GameHistory.countDocuments()
    ]);
    res.json({
      totalUsers,
      totalGames,
      page,
      pageSize,
      users
    });
  }));

  app.use((req, res) => res.status(404).json({ error: "Not found." }));
  app.use((error, req, res, next) => {
    console.error("Request failed.", error);
    if (res.headersSent) return next(error);
    res.status(500).json({ error: "The request could not be completed." });
  });

  return app;
}

let vercelApp = process.env.MONGODB_URI && process.env.SESSION_SECRET
  ? createApp()
  : null;
const serverlessApp = express();
serverlessApp.use((req, res, next) => {
  if (!vercelApp) {
    try {
      vercelApp = createApp();
    } catch (error) {
      return next(error);
    }
  }
  return vercelApp(req, res, next);
});

async function startServer() {
  validateConfiguration();
  await ensureDatabaseReady(process.env.MONGODB_URI);
  const app = vercelApp || createApp();
  const server = app.listen(port, host, () => {
    console.log(`Photo Fly Challenge is running at ${baseUrl}`);
  });
  return server;
}

if (require.main === module) {
  startServer().catch(error => {
    console.error("Could not start Photo Fly Challenge.", error);
    process.exitCode = 1;
  });
}

serverlessApp.createApp = createApp;
serverlessApp.startServer = startServer;
serverlessApp.validateConfiguration = validateConfiguration;

module.exports = serverlessApp;
