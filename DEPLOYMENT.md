# Deploy Diagnostics desk to Vercel

## Import the project

Extract `gsx-diagnostics-vercel.zip`, put the extracted `gsx-diagnostics` folder in your Git repository and import it in Vercel. If deploying from the Education Advantage repository, select **projects/gsx-diagnostics** as the Root Directory.

Use these settings:

| Setting | Value |
|---|---|
| Framework preset | Other |
| Node.js | 24.x |
| Install command | npm ci |
| Build command | npm run build |
| Output directory | dist |
| Fluid compute | Enabled |
| Function memory | At least 2 GB, set in the dashboard |
| Function duration | 300 seconds, configured in vercel.json |
| Region | Sydney (syd1), configured in vercel.json |

`vercel.json` includes the Chromium binary in the function and routes `/api/connect-all`, `/api/connect`, `/api/report`, `/api/gsx-connect` and `/api/find-my` to `api/index.js`. Do not deploy `dist/` alone: that would omit the API.

## Set environment variables

### SESSION_ENCRYPTION_KEY — required

Generate a random 32-byte hexadecimal key on your own machine:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Paste the generated value into Vercel's **Environment Variables** as `SESSION_ENCRYPTION_KEY`. Do not commit it or put it in a frontend/public variable. Use distinct keys for Production and Preview environments. Rotating a key invalidates that environment's app sessions.

### APP_ORIGIN — additional production alias or custom domain

On Vercel, `https://diagmagic.sandwich.codes` is registered in the app's trusted origins. No `APP_ORIGIN` setting is needed for that address. For another alias or custom domain, set the exact origin users will open, without a path or trailing slash:

```text
APP_ORIGIN=https://your-project.vercel.app
```

For a custom domain, use that domain instead. The current deployment's automatic `VERCEL_URL` hostname is accepted as well, so preview deployments work without weakening origin checks. Never put a GSX password or copied Apple request into deployment environment variables.

The `.env.example` file contains names and examples only; it contains no usable key.

## Deploy

Enable Vercel Deployment Protection for the intended users, then deploy the imported project. This package does not provision a Vercel project, purchase services or publish automatically.

For a linked project, the equivalent CLI commands are:

```bash
vercel
vercel --prod
```

Set the encryption key before using either deployment. A `CONFIGURATION` error means the encryption key is missing or malformed. An `ORIGIN` error means the request failed the trusted-origin, matching-host or app-header checks. Accepted Vercel origins are `https://diagmagic.sandwich.codes`, `APP_ORIGIN` (if set) and the current deployment hostname. After changing an environment variable, redeploy for it to take effect.

## Verify after deployment

1. Open the deployment. Confirm the page begins with the main introduction and has no navbar.
2. Paste one fresh GSX `/api/launch` request copied as cURL (bash) and select **Connect services**. Confirm both GSX and Diagnostics show as connected.
3. Export one known serial. Confirm the PDF's serial, date and contents against Apple.
4. Run two known serials. Confirm the first result and its PDF appear before the second finishes; CSV and combined PDF downloads should remain hidden until completion.
5. Check a serial with a known active Find My warning and one without. Confirm results appear individually and the separate CSV becomes available at the end. “Not flagged” is not an explicit “Off” result.
6. If Diagnostics cannot connect automatically, confirm Find My remains available and the separate Diagnostics connection can recover without reconnecting GSX.
7. Select **Disconnect and clear both**. Confirm both connections, results and exports clear.

The combined connection has been verified locally against Apple using serverless Chromium. A deployment check from Vercel remains necessary: Apple may reject a copied session when its IP or browser environment changes. Reconnect with a fresh GSX request if that happens. The app reports each service's connection state separately and retains a Diagnostics-only fallback.

## Operational behaviour

No database, Redis, Blob store or external browser service is required. A device is processed entirely within one HTTP request. Keep the browser tab open for the batch; there is no durable background queue or reload recovery. ZIP and CSV generation happen in the browser.

There is a 240-second application deadline per request, a 4,000,000-byte JSON response ceiling and a 64 MiB aggregate PDF limit per browser batch. These are deliberate application limits; increasing Vercel's plan limits alone does not change them. A long history scan or unusually large PDF reports an explicit failure.

Sessions use authenticated encryption and 30-minute expiry, renewed on successful requests for that service. Tokens are bound separately to GSX or Diagnostics. Cookies are restored into isolated browser contexts and those contexts close after each request. App disconnect clears both browser tokens and all results; it does not revoke Apple's session. Rotating the deployment encryption key invalidates all app tokens.

## Platform references

Configuration was checked against the official documentation on 2 December 2026:

- [Vercel Node.js runtime](https://vercel.com/docs/functions/runtimes/node-js)
- [Vercel function limits](https://vercel.com/docs/functions/limitations)
- [Vercel function configuration, including binary inclusion and memory settings](https://vercel.com/docs/project-configuration/vercel-json)
- [Sparticuz Chromium: Playwright integration and serverless binaries](https://github.com/Sparticuz/chromium)
