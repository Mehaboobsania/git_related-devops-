# Order Workflow with AWS Step Functions + Lambda

A small order-processing system. Orders come in through an HTTP API, are persisted in MongoDB, and are processed by an AWS Step Functions workflow backed by AWS Lambda. A React dashboard can place orders and inspect recent order history.

## Repository layout

| Path | Purpose |
| --- | --- |
| `frontend/` | React + TypeScript dashboard (`frontend/build` is the production output). |
| `infra/` | AWS CDK v2 TypeScript stack (`InfraStack`). Creates S3 hosting, an S3 order-receipts bucket, API Gateway, Lambda functions, Step Functions, SQS/SNS, and related IAM. |
| `lambdas/api/` | API Gateway handler: `GET /orders`, `POST /orders`, CORS preflight; starts Step Functions executions. |
| `lambdas/validate/` | Validates `{ orderId, customerId, amount }`, then atomically creates the MongoDB order if it does not already exist. |
| `lambdas/charge/` | Simulated payment step; marks an order `CHARGED` and returns `paymentId`. |
| `lambdas/fulfil/` | Simulated warehouse step; marks an order `FULFILLED` and returns `trackingId`. |
| `lambdas/notify/` | Simulated customer notification; marks an order `COMPLETED` and logs a receipt. |
| `statemachine/order-workflow.asl.json` | Standalone Amazon States Language reference. Placeholders such as `${ValidateLambdaArn}` must be substituted. The CDK app currently builds its own chain in `infra/lib/infra-stack.ts`. |

## Workflow

1. **ValidateOrder** — validates input and creates a `VALIDATED` order. Invalid input or a processing failure in validation, charging, or fulfilment routes to `OrderFailed`.
2. **ChargePayment** — runs only after validation. The current simulated payment succeeds only when `0 < amount < 10000`.
3. **FulfilOrder** — runs only after payment; returns a generated tracking ID.
4. **NotifyCustomer** — sends/logs the confirmation notification. The current CDK `NotifyCustomer` failure handler goes to `OrderCompleted`.
5. **OrderCompleted** / **OrderFailed** — terminal `Succeed` / `Fail` states.

The CDK Step Functions machine is an **Express** workflow named `OrderWorkflow`, with a five-minute timeout. MongoDB `orderId` values are unique; orders have `orderId`, `customerId`, `amount`, `status`, and `createdAt` fields.

## API

- `POST /orders` — body `{ "customerId": "CUST-123", "amount": 25 }`. `customerId` must be provided; `amount` must be numeric. Returns `{ orderId, executionArn, message }`. Order IDs are generated as `ORD-${Date.now()}`. A missing `customerId` or `amount` returns HTTP 400; other errors return HTTP 500. The currently simulated charge requires `amount > 0`, and payment succeeds only below `10000`.
- `GET /orders` — returns up to 20 recently created orders, newest first.
- `OPTIONS` — CORS preflight.

The API Lambda currently pins its Step Functions client region to `ap-south-1`. Deploy infrastructure in that region, or update `lambdas/api/index.ts`, if using another region.

## Prerequisites

- **Node.js 20+** (CDK Lambda runtime is Node.js 20; local verification on newer LTS Node versions also works) and npm.
- **MongoDB** reachable by the Lambda functions, such as MongoDB Atlas or a local development database.
- **AWS** account, credentials, CDK bootstrap, and region for deployment. These are not required to compile TypeScript or run the local tests.
- `MONGODB_URI` must be set before invoking any order Lambda. Example shape only — never commit real credentials:

  ```bash
  MONGODB_URI=mongodb://localhost:27017/orders
  STATE_MACHINE_ARN=arn:aws:states:ap-south-1:123456789012:stateMachine:OrderWorkflow
  ```

  Each Lambda calls `dotenv`, so local invocation can read a `.env` file; `.env` is git-ignored. `MONGODB_URI`, `STATE_MACHINE_ARN`, and any other secrets should come from protected deployment configuration; production secrets should prefer a secrets manager over embedding connection strings in source or synthesized templates. `STATE_MACHINE_ARN` is injected by CDK for `ApiHandlerFunction`; it is required when calling `lambdas/api` outside CDK. The infrastructure also injects `ORDER_BUCKET` and passes an empty `MONGODB_URI` if no value is set at synthesis time.

## Build and test

### Lambda TypeScript + repository root

```bash
npm install
npm run build
```

The root `tsc` build emits JavaScript, declaration, and source-map output next to `lambdas/**` sources. The root `tsconfig.json` excludes the separate `frontend/`, `infra/`, and `statemachine/` projects. There is no repository-root test script or test suite; run the nested project tests below.

### Frontend

```bash
cd frontend
npm install
npm test -- --watchAll=false   # CI=true npm test also runs once
npm run build
```

The dashboard currently uses the `API_URL` constant in `frontend/src/App.tsx`. Point it at your API Gateway `ApiUrl` output with no trailing slash; the app appends `/orders`. The API Gateway output usually ends in `/prod`, not `/orders`. The existing value can be replaced when deploying.

### AWS CDK infrastructure

```bash
cd infra
npm install
npm run build
npm test

# Build frontend/build first (from frontend/: npm run build)
npx cdk synth
```

`npx cdk synth` does not deploy. A clean synthesis needs `frontend/build` for `s3deploy.Source.asset('../frontend/build')`. Synthesis was verified locally. It is environment-agnostic unless an environment is added in `infra/bin/infra.ts`.

Deployment, which was **not** run or verified, would additionally require AWS credentials, a bootstrapped CDK environment, `MONGODB_URI`, and Lambda packaging for runtime dependencies. Do **not** run `npx cdk deploy` until those are intentionally configured. The current `lambda.Code.fromAsset` entries package `lambdas/<name>`; building the root TypeScript emits in-place JavaScript, but it does not by itself bundle `node_modules`. Accordingly, local TypeScript compilation + `cdk synth` are verified, while a full deployed runtime is not.

## Configuration reference

| Variable | Used by | Notes |
| --- | --- | --- |
| `MONGODB_URI` | All order Lambdas; infrastructure when synthesizing/deploying | Required at runtime. CDK injects `process.env.MONGODB_URI || ''`. Keep real connection strings out of source control. |
| `STATE_MACHINE_ARN` | `lambdas/api` | CDK injects it. Required for starting executions when running outside CDK. |
| `ORDER_BUCKET` | Injected into order Lambdas by CDK | Order-receipts bucket name; not required for local typechecking. |
| MongoDB credentials in `MONGODB_URI` / AWS credentials | Your runtime, not this repository’s code | Supply credentials only for deployment/runtime; never commit keys. |

Generated artifacts (`node_modules/`, `dist/`, `cdk.out/`, `.cdk.staging`, `frontend/build`, emitted `*.js`, `*.d.ts`, source maps, `.env`, `*.tsbuildinfo`, `*.log`) are not intended for source control. The checked-in `infra/jest.config.js` is source configuration, not generated output.
