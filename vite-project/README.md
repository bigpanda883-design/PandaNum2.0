# Panda Number

Panda Number is a React/Vite client backed by an Express API and MongoDB. Wallet
deposits use NeuraPay; number purchases and SMS verification use the existing
Yankee Verify integration.

## Local development

1. Install dependencies with `npm ci`.
2. Create `.env.server` using the variable names in [`.env.example`](./.env.example).
   Set `Mongodb_URI` to the MongoDB connection string. Keep it private; never
   put it in a `VITE_*` variable or commit it.
3. For NeuraPay local testing, set `NEURAPAY_MODE` and the server-side keys in
   `.env.server`.
4. Run `npm run dev` to start the API and Vite together. Stop that process with
   Ctrl+C before starting it again.

Check `http://localhost:8787/api/payments/config` to confirm which provider
the local API is serving and which settings are missing. The NeuraPay webhook
route is `/api/webhooks/neurapay`.

The local NeuraPay contract check uses a mock provider and does not make live
payment requests:

```powershell
node --env-file=.env.server scripts/api-neurapay.mjs
npm run build
```

See [`docs/neurapay.md`](./docs/neurapay.md) for staging, production, webhook,
and settlement configuration.
