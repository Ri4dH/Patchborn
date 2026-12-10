import { BRAND, DEMO_LOGIN } from "@patchborn/shared";
import { connection } from "next/server";
import { SignIn } from "./sign-in";

export default async function LoginPage() {
  await connection(); // read DEMO_MODE / AUTH_ALLOW_PASSWORD at request time, not build time
  return (
    <div className="mx-auto mt-16 max-w-sm text-center">
      <h1 className="text-2xl font-semibold">Sign in to {BRAND.name}</h1>
      <p className="mt-2 text-sm text-slate-600">
        Protect your app in two lines. We only read what we need.
      </p>
      <div className="mt-8">
        <SignIn
          allowPassword={
            process.env.NEXT_PUBLIC_ALLOW_PASSWORD === "true" ||
            process.env.AUTH_ALLOW_PASSWORD === "true"
          }
          demo={process.env.DEMO_MODE === "true" ? DEMO_LOGIN : null}
        />
      </div>
    </div>
  );
}
