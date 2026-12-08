import { Suspense } from "react";
import { Finish } from "./finish";

export default function GitHubCallbackPage() {
  return (
    <Suspense fallback={<p>Connecting…</p>}>
      <Finish />
    </Suspense>
  );
}
