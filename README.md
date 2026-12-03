# Photo Fly Challenge

Photo Fly Challenge is a browser game with email-and-password accounts, MongoDB score history, and a protected admin dashboard. It does not use Google sign-in.

The supplied character image and soundtrack/game-over MP3s are not included in the repository. Add an image and audio files you have rights to distribute using the optional filenames `default-character.png`, `default-soundtrack.mp3`, and `game-over-dialogue.mp3`, or upload your own photo and song through the game.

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
