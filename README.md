# Photo Fly Challenge

Photo Fly Challenge is a browser game with email-and-password accounts, MongoDB score history, and a protected admin dashboard. It does not use Google sign-in.

The default character image is served from `public/images/default-player.webp` and is preloaded before a flight can start. The default soundtrack is served from `public/audio/bg-music.mp3` and starts after the player clicks **Start game**. The music upload control remains available. The game-over track is served from `public/game-over-dialogue.mp3` and plays when a flight ends. Only add media you have rights to distribute; custom photos remain local to each player's browser.

## Configure MongoDB Atlas

1. Create an Atlas project and cluster.
2. In **Database Access**, create a database user with a strong password.
3. In **Network Access**, allow the IP address of the machine running this app. Avoid `0.0.0.0/0` for a deployed database.
4. Choose **Connect → Drivers**, copy the Node.js connection string, replace its user/password/cluster placeholders, and use a database name such as `photo_fly_challenge`. URL-encode special characters in the database password.

The app creates a `users` collection containing each user's name, normalized unique email, bcryptjs password hash, registration date, highest score, and games played. Password reset tokens and Mongo-backed sessions are stored separately. Passwords and hashes are never returned by the API or admin dashboard.

## Configure the app

1. Install Node.js 20 or newer.
2. In this directory, install dependencies with `npm install`.
3. Copy `.env.example` to `.env` (PowerShell: `Copy-Item .env.example .env`).
4. Set `MONGODB_URI` to your MongoDB connection string. For a local MongoDB server, use `mongodb://localhost:27017/photo_fly_challenge`; for Atlas, use the connection string from Atlas. Set `SESSION_SECRET` to a new random value of at least 32 characters. Generate one locally with:

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

5. Add the email address(es) allowed to use `/admin` to `ADMIN_EMAILS`, separated by commas. An empty value denies all admin access.
6. To enable **Forgot password**, configure all SMTP values: `MAIL_HOST`, `MAIL_PORT`, `MAIL_SECURE` (`true` or `false`), `MAIL_USER`, `MAIL_PASSWORD`, and `MAIL_FROM`. Use the credentials or app password supplied by your email provider. If these values are left blank, registration and login work, while password reset returns a clear configuration error.
7. Run `npm run dev` while developing, or `npm start` for a normal start, then open `http://127.0.0.1:8765`.

Keep `.env` private; it is git-ignored. Never send database or SMTP credentials through chat. In production, set `NODE_ENV=production`, serve the site over HTTPS, and set `BASE_URL` to its public HTTPS origin. If TLS terminates at a trusted reverse proxy, set `TRUST_PROXY=1`.

## Deploy to Vercel

This repository exports the Express app from `index.js` for Vercel's Express runtime. Static browser assets live in `public/`; authenticated game and admin scripts remain served through protected Express routes. Vercel sets `VERCEL_URL` automatically, which is used as the public origin for same-origin checks and password-reset links unless `BASE_URL` is explicitly set.

In the Vercel project settings, add `MONGODB_URI` and `SESSION_SECRET` for Production and Preview (and Development if using `vercel dev`). `SESSION_SECRET` must contain at least 32 characters. Set `ADMIN_EMAILS` if you need an admin account. SMTP variables are optional and only required for password reset email. Ensure your MongoDB Atlas network access allows connections from your Vercel deployment; without a static egress configuration, Atlas IP allowlisting can prevent the function from connecting. Use an Atlas/Vercel networking option appropriate to your plan rather than exposing the database broadly.

## Authentication and player data

- Registration validates the name, email, password, and confirmation. Email addresses are normalized and protected by a unique MongoDB index.
- Passwords use bcryptjs with a work factor of 12; passwords must be at least 8 characters and no more than 72 UTF-8 bytes.
- Login uses a generic incorrect-credentials response and regenerates the session ID on success.
- Sessions use HTTP-only, SameSite=Lax cookies stored in MongoDB. Authenticated game and score APIs derive the user ID from the session; clients cannot choose another user's ID.
- Each completed flight is written to game history and updates that account's game count and personal best in a MongoDB transaction. Use an Atlas replica set (Atlas clusters support transactions).
- Password reset links contain a one-time random token; only its SHA-256 hash is stored in MongoDB, and the token expires after one hour. Resetting a password invalidates existing sessions.
- The admin dashboard and its API require both a signed-in account and an email in `ADMIN_EMAILS`. Admin responses contain names, emails, registration dates, scores, and game counts, never password hashes.

## Tests

Run the automated authentication and persistence tests with:

```sh
npm test
```

The tests use an isolated in-memory MongoDB replica set and do not require or modify the configured Atlas database.
