import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";

// Every request to /api/auth/* (sign-up, sign-in, sign-out...) goes to Better Auth.
export const { GET, POST } = toNextJsHandler(auth);