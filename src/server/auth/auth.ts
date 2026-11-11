import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import { account, session, user, verification } from "../db/schema.ts";

const baseURL = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const secret = process.env.BETTER_AUTH_SECRET;
if (!secret) throw new Error("BETTER_AUTH_SECRET is not set");

export const auth = betterAuth({
  baseURL,
  secret,
  trustedOrigins: [baseURL],
  database: drizzleAdapter(db, {
    provider: "mysql",
    camelCase: true,
    schema: { user, session, account, verification },
  }),
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
  },
  user: {
    additionalFields: {
      role: {
        type: "string",
        required: true,
        defaultValue: "staff",
        input: false,
      },
      deactivatedAt: {
        type: "date",
        required: false,
        input: false,
      },
      status: {
        type: "string",
        required: false,
        defaultValue: "active",
        input: false,
      },
      lastLoginAt: {
        type: "date",
        required: false,
        input: false,
      },
      activatedAt: {
        type: "date",
        required: false,
        input: false,
      },
      pendingEmail: {
        type: "string",
        required: false,
        input: false,
      },
    },
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 60,
    customRules: {
      "/sign-in/email": { window: 300, max: 20 },
    },
  },
  databaseHooks: {
    session: {
      create: {
        before: async (nextSession) => {
          const rows = await db
            .select({ status: user.status })
            .from(user)
            .where(eq(user.id, nextSession.userId))
            .limit(1);
          if (rows[0]?.status !== "active") return false;
        },
        after: async (created) => {
          await db.update(user).set({ lastLoginAt: new Date() }).where(eq(user.id, created.userId));
        },
      },
    },
  },
  plugins: [nextCookies()],
});
