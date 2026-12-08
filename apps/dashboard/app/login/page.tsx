import { BRAND } from "@patchborn/shared";
import { SignIn } from "./sign-in";

export default function LoginPage() {
  return (
    <div className="mx-auto mt-16 max-w-sm text-center">
      <h1 className="text-2xl font-semibold">Sign in to {BRAND.name}</h1>
      <p className="mt-2 text-sm text-slate-600">
        Protect your app in two lines. We only read what we need.
      </p>
      <div className="mt-8">
        <SignIn allowPassword={process.env.NEXT_PUBLIC_ALLOW_PASSWORD === "true"} />
      </div>
    </div>
  );
}
