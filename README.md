# TexQMS — Textile Quality Inspection Management

A MERN stack + Cloudinary college mini project for managing textile production batches, fabric quality inspections, yarn inspections with photo capture/upload, assignment alerts, advisory AI checks, and PDF reporting.

## Features by Module

- **Authentication & Role-Based Access Control (RBAC):**
  - `bcryptjs` password hashing (`select: false` + safe JSON transforms; password hashes are never returned by APIs).
  - JWT authentication via `HttpOnly` cookie + `Authorization: Bearer` header support, clear logout flow, and login rate limiting.
  - Public self-registration is omitted; the first Admin is seeded safely via environment variables, and Admins provision plant users via `/api/users`.
- **Roles & Permissions:**
  - **Admin (`admin`):** Manage users (`GET/POST/PATCH /api/users`), manage all production batches, view all fabric & yarn inspections, view full dashboard/history/reports.
  - **Production Manager (`production_manager`):** Manage their own production batches, assign inspectors, and view fabric/yarn inspections, history, dashboard counts, and CSV reports for their own production.
  - **Production Inspector (`production_inspector`):** View production batches assigned to them, create and edit their own fabric & yarn inspections (including Cloudinary image uploads) for assigned batches, and view their own dashboard/history/reports.
- **Production Batch Management (`/batches`):** Unique uppercase `batchCode`, fabric type, quantity/unit, production date, status tracking (`planned`, `in_progress`, `ready_for_inspection`, `inspected`, `on_hold`), inspector assignment, and search/status filters.
- **Textile Quality Inspections (`/inspections`):** Batch-linked fabric inspection records (`in_process`, `final_fabric`, `shrinkage_gsm`, `visual_defect`), measured GSM, shrinkage %, defect count, defect details, notes, and filters.
- **Yarn Inspections, Photo Upload & AI Defect Advisory (`/yarn-inspections`):** Yarn lot tests (`yarnCountNe`, `tensileStrengthCn`, `evennessPercent`, `result`, `defectNotes`) with drag-and-drop, file-picker (`Upload photo`), and device camera image selection (`Capture Yarn Image`), live upload progress through the Express API (`POST /api/yarn-inspections/upload-image` and `/upload-images`) to Cloudinary validating MIME type, extension/magic bytes (JPEG/PNG/WebP), and size (max `5 MB`). Only Cloudinary secure URLs and `publicId`s are stored in MongoDB. Inspectors can optionally run **`Analyze defects`** (`POST /api/yarn-inspections/analyze-defects`), which calls **Gemini** first and falls back to **Groq** only on failure/unavailability/unusable output, returning an advisory summary without altering manual pass/fail inspection results.
- **Role-Aware Dashboard, Combined History & Reports (`/`, `/history`, `/reports`):** Role-filtered summary counts, recent batches & inspections, unified fabric + yarn history filters, batch-level summary breakdown, and CSV export (`GET /api/reports/export.csv`) with formula-injection protection.

## Folder Structure

```text
textile_management/
├── client/                  # React + Vite frontend (JavaScript)
│   ├── .env.example
│   ├── package.json
│   └── src/
│       ├── api/             # Fetch wrapper with cookie credentials
│       ├── components/      # AppLayout, ProtectedRoute, Feedback states
│       ├── constants/       # Roles, statuses, upload validation helpers
│       ├── context/         # AuthContext (session, login, logout)
│       └── pages/           # Dashboard, Batches, Inspections, Yarn, History, Reports, Users, Login
├── server/                  # Node.js + Express + Mongoose API (JavaScript)
│   ├── .env.example
│   ├── package.json
│   ├── scripts/             # Syntax check runner
│   └── src/
│       ├── config/          # Environment validation & MongoDB connection
│       ├── constants/       # Role constants
│       ├── middleware/      # Auth, RBAC, Multer image upload, central error handler
│       ├── models/          # User, Production, Inspection, YarnInspection
│       ├── routes/          # Auth, Users, Batches, Inspections, Yarn, Dashboard, History, Reports
│       ├── scripts/         # Env-driven first-admin seeder (seedAdmin.js)
│       ├── services/        # Cloudinary upload/cleanup adapter
│       ├── tests/           # Node test runner + Supertest integration & E2E tests
│       ├── utils/           # asyncHandler & role/filter scoping helpers
│       └── validators/      # Zod request validation & normalization schemas
├── scripts/
│   └── dev.mjs              # Cross-platform dev runner for client + server
├── .gitignore
├── package.json             # Root scripts
└── README.md
```

## Prerequisites

- **Node.js** 18+ (tested with Node 26)
- **npm** 9+
- **MongoDB** (local MongoDB Community Server or MongoDB Atlas URI)
- **Cloudinary** account (optional for local non-upload work; required for yarn image uploads)

## Installation & Environment Setup

1. **Install dependencies**

   ```bash
   npm --prefix server install
   npm --prefix client install
   ```

2. **Create environment files from `.env.example`**

   Copy the templates (never commit real `.env` files — `.gitignore` ignores them):

   - Windows PowerShell:
     ```powershell
     Copy-Item server\.env.example server\.env
     Copy-Item client\.env.example client\.env
     ```
   - macOS / Linux:
     ```bash
     cp server/.env.example server/.env
     cp client/.env.example client/.env
     ```

   Configure `server/.env`:
   - `PORT`: API server port (default `5000`)
   - `MONGO_URI`: MongoDB Atlas or local connection string (`MONGODB_URI` is also accepted as a fallback)
   - `MONGO_DB_NAME`: Database name (defaults to `textile_management`)
   - `CLIENT_ORIGIN`: Allowed frontend origin (default `http://localhost:5173`)
   - `JWT_SECRET`: Non-placeholder secret string (`>= 16` characters)
   - `JWT_EXPIRES_IN`: Token lifetime (default `1d`)
   - `COOKIE_NAME`: Auth cookie name (default `tqim_token`)
   - `SEED_ADMIN_NAME`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD`: Used once by `npm run seed:admin` (minimum 8-character non-placeholder password)
   - `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`: Server-side Cloudinary credentials required to enable image uploads on `/yarn-inspections` (optional for non-upload testing)
   - `GEMINI_API_KEY`, `GROQ_API_KEY`: Optional server-side API keys for AI-assisted yarn defect detection (`GEMINI_MODEL` defaults to `gemini-3.5-flash-lite`; `GROQ_MODEL` defaults to `qwen/qwen3.8-27b`)

   Leave `client/.env` (`VITE_API_BASE_URL=`) blank during local development so Vite proxies `/api/*` directly to `http://localhost:5000`.

## MongoDB Setup

- **Option A — MongoDB Atlas (Recommended):**
  1. In MongoDB Atlas **Network Access**, allow your current IP address (or `0.0.0.0/0` temporarily for a college demo).
  2. In `server/.env`, replace `<db_password>` inside `MONGO_URI` with your Atlas database user password (URL-encode special characters like `@`, `:`, `#`, `/`).
  3. Keep `MONGO_DB_NAME=textile_management` so Mongoose connects to the `textile_management` database.
  4. Verify the connection:
     ```bash
     npm run check:db
     ```
- **Option B — Local MongoDB Community Server:**
  1. Ensure MongoDB service is running (default port `27017`).
  2. Set `MONGO_URI=mongodb://127.0.0.1:27017/textile_management` in `server/.env`.

Note: The server connects to MongoDB before listening and fails startup immediately if `MONGO_URI` is missing, invalid, or still contains `<db_password>`.

## Cloudinary & AI Defect Detection Setup

### Cloudinary Image Storage
1. Create a free Cloudinary account at [cloudinary.com](https://cloudinary.com).
2. Open **Programmable Media → Dashboard** and copy your **Cloud Name**, **API Key**, and **API Secret**.
3. Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` in `server/.env` (server-side only; never exposed to the client).
4. If these variables are left as placeholders locally, the API reports `cloudinaryConfigured: false` on `/api/health`, shows a setup banner in the Yarn Inspections UI, and keeps non-upload features working.

### AI-Assisted Defect Detection (Gemini + Groq Fallback)
1. Get a Gemini API key from Google AI Studio and set `GEMINI_API_KEY` in `server/.env` (primary vision provider).
2. Optionally get a Groq API key from console.groq.com and set `GROQ_API_KEY` in `server/.env` (used only as an automatic fallback if Gemini fails, is unconfigured, or returns unusable JSON).
3. Neither key is ever exposed to the React client. AI responses remain strictly advisory and never automatically mark an inspection as passed or failed. If both providers are unavailable or unconfigured, inspectors can still enter results manually and save records.

## First Admin Creation & Demo Flow

No default admin password is hardcoded in source code.

1. Set `SEED_ADMIN_NAME`, `SEED_ADMIN_EMAIL`, and a strong `SEED_ADMIN_PASSWORD` (`>= 8` characters) in `server/.env`.
2. Run the idempotent admin seed script:

   ```bash
   npm run seed:admin
   ```

3. Start both apps in development:

   ```bash
   npm run dev
   ```

   - Frontend: `http://localhost:5173`
   - Backend API: `http://localhost:5000` (health check at `GET /api/health`)

4. **College Demo Walkthrough:**
   1. Sign in as the seeded **Admin**, open **User Management**, and create a `Production Manager` and a `Production Inspector`.
   2. Log out, sign in as the **Production Manager**, open **My Production Batches**, create a batch, and assign the `Production Inspector`.
   3. Log out, sign in as the **Production Inspector**, open **Assigned Batches**, record a **Quality Inspection** and a **Yarn Inspection** (with optional Cloudinary photo upload).
   4. Review role-scoped counts on **Dashboard**, browse **Inspection History**, open detail views, and export a filtered CSV from **Reports**.

## Checks, Build & Tests

- **Server syntax check (all files under `server/src`):** `npm run check:server`
- **Server integration & E2E tests:** `npm run test:server` (uses `MONGODB_TEST_URI` if set, or spawns an isolated temporary local `mongod`; Cloudinary, Gemini, and Groq calls are mocked in automated tests so no live external credentials are required)
- **Client unit & UI tests:** `npm run test:client`
- **Client production build:** `npm run build`
- **Run all server & client tests:** `npm test`
