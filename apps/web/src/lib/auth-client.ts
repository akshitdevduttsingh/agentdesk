import { createAuthClient } from "better-auth/react";

// The browser-side helper. It calls our /api/auth/* routes for us,
// e.g. authClient.signUp.email(...) → POST /api/auth/sign-up/email
export const authClient = createAuthClient();