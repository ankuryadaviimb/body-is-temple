import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { AuthError, AuthUnavailableError, requireUser } from "@/lib/supabase/server";

/** Every app page checks the session on the server too (defense in depth with proxy.ts). */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  try {
    await requireUser();
  } catch (err) {
    if (err instanceof AuthError) redirect("/login");
    // Supabase unreachable: the shell holds no personal data (it comes through the API,
    // which checks the session), so open the app and let it sync when the link is back.
    if (!(err instanceof AuthUnavailableError)) throw err;
  }
  return <AppShell>{children}</AppShell>;
}
