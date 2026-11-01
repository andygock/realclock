# Real Clock

A minimal clock that estimates server time even if your local clock is incorrect. It samples the web server's clock and compensates for network latency, assuming similar delays in each direction. Accuracy depends on server time synchronisation, network conditions and browser scheduling; it is not guaranteed to be exact.

![screenshot](./screenshot.png)

The colour changes at each multiple of 5 seconds to assist in synchronising a physical watch or clock.

[Live Demo](https://time.gock.net/)

## Install

Use Node.js 22 or newer and pnpm 12. The `packageManager` field pins pnpm to `12.3.4`; use that version for reproducible installs. Use pnpm for package management because the workspace contains dependency overrides.

```sh
pnpm install --frozen-lockfile
pnpm start
```

This will start the server on port `3007` by default. You can change the port by setting the `PORT` environment variable before starting the server.

For development, `pnpm dev` enables Node's inspector and file watching. Keep the inspector restricted to your local machine.

## Configuration

Set environment variables before starting the server, or put them in an untracked `.env` file in the working directory.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3007` | Integer TCP port from `1` to `65535`. |
| `ALLOWED_ORIGINS` | Empty | Comma-separated exact origins allowed to request the API with an `Origin` header. Whitespace around entries is ignored. |
| `TRUST_PROXY` | `false` | Proxy hop count, comma-separated IP/CIDR list, or Express named ranges (`loopback`, `linklocal`, `uniquelocal`). |

Example `.env` for a reverse proxy on the same host:

```dotenv
PORT=3007
ALLOWED_ORIGINS=https://time.example.com,https://dashboard.example.com
TRUST_PROXY=loopback
```

Without `ALLOWED_ORIGINS`, requests containing an `Origin` header receive `403`. Requests without that header, including the page's normal same-origin GET and command-line clients, remain allowed. Static files do not use this CORS restriction. CORS is not authentication; clients outside browsers can omit or supply an origin.

Keep `TRUST_PROXY=false` for direct connections. When deploying behind a proxy, trust only its actual addresses or subnets and ensure it handles forwarded headers correctly. A hop count is safe only when every route to the application has the expected proxy topology and clients cannot bypass it. `TRUST_PROXY=true` is rejected. An incorrect setting can allow spoofed client addresses or group unrelated users under the proxy's rate limit.

## Time synchronisation

The client takes five samples, requires at least three successes, and uses the median offset from the fastest three. It retries every five minutes and when the page becomes visible. Each request has a five-second timeout covering both headers and body consumption.

Before the first success the display uses dimmed local time. Failed refreshes retain the previous estimate, dim the display and show a warning. Estimates also become stale after five minutes and thirty seconds without a successful refresh. Successful retries refresh both the clock and status text.

Statistics report the estimated local clock difference in seconds (`s`), the spread between selected samples in milliseconds (`ms`), and the fastest round-trip latency (`RTT`) in milliseconds. Hover over the status text for the label definitions. Sample spread describes repeatability and is not an accuracy bound: consistently asymmetric network latency can still bias every sample.

The digital display uses the browser's local time zone. The analogue component follows local daylight-saving changes unless configured with a fixed `timezone-offset-minutes` attribute or `setTimezoneOffsetMinutes()` call. Removing the attribute restores the local time zone.

## Static Files

The server serves the static clock page from the `public/` directory. You can access it by navigating to:

    http://localhost:3007/

## API Endpoint

The server provides an API endpoint at `/api/time` that returns a JSON object with two properties: `milliseconds` and `datetime`.

- `milliseconds` represents the current time in milliseconds past Unix epoch.
- `datetime` represents the current date and time in UTC format with milliseconds included.

Example request:

    curl http://localhost:3007/api/time

Example response:

    {
      "milliseconds": 1648594225793,
      "datetime": "2022-03-29T22:50:25.793Z"
    }

## Rate limiting

This server uses express-rate-limit for `/api` requests. Static files are not rate-limited.

- Per-IP limit: 50 requests per one-minute window.
- Shared limit: 500 requests per one-minute window, across clients that pass the per-IP limiter.

If a client exceeds these limits, the server will respond with a `429 Too Many Requests` status code.

The per-IP limiter runs first, so requests it rejects do not consume the shared quota. Both limiters run before CORS, so rejected origins still count towards the limits.

The default stores are in memory, separate for each Node.js process, and reset when that process restarts. Multiple PM2 workers or server instances do not share counters; use a shared store if deployment-wide limits are required.

Adjust `apiPerIpLimiter` and `apiGlobalLimiter` in `app.js` to change these limits. API time responses must not be cached by reverse proxies or CDNs; the endpoint sends `Cache-Control: no-store, no-cache, must-revalidate`.

## Checks and browser support

```sh
pnpm check
pnpm test
```

The checks validate JavaScript syntax. Tests use Node's built-in test runner, local HTTP requests, controlled timers and DOM stand-ins; they do not launch a browser.

The page targets modern Chrome, Edge, Firefox and Safari with JavaScript modules, Fetch, AbortController, `replaceChildren()` and `requestAnimationFrame()`. The optional analogue clock also requires custom elements, Shadow DOM and Web Animations; it is skipped if those component APIs are unavailable. There is no bundler, transpilation step or legacy-browser polyfill bundle.

## Using PM2

Install PM2 separately on the deployment host. In a POSIX shell, start the server on port `3007` and name it `realclock`:

    PORT=3007 pm2 start ./app.js --name "realclock"

And to stop or remove it:

    pm2 stop realclock
    pm2 delete realclock

Run `bash update.sh` on the deployment host to update an existing installation. It checks prerequisites, requires a clean checkout, resolves the PM2 application by its working directory, fast-forwards from `origin/master`, installs the frozen lockfile and restarts the selected application. It stops if a step fails; it does not roll back a completed pull or installation.

If multiple PM2 applications use the checkout, select one explicitly:

```sh
PROJECT_NAME=realclock bash update.sh
```

## Keep server time accurate

On Debian and Ubuntu, install chrony and enable its service:

```sh
sudo apt install chrony
sudo systemctl enable --now chrony
chronyc tracking
```

Let chrony continuously correct drift. If startup stepping is needed, configure a suitable bounded `makestep` policy in chrony's configuration, for example `makestep 1.0 3` to permit stepping for offsets over one second during its first three updates. Do not schedule recurring `chronyc makestep` commands: they jump the system clock and can disrupt applications. See the [chrony configuration manual](https://chrony-project.org/doc/4.7/chrony.conf.html#makestep).

For a deliberate one-off correction during setup:

```sh
sudo chronyc makestep
```

## Licence

This project is licensed under the MIT License. See the LICENSE file for details.
