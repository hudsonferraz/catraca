import { NavLink, Outlet } from "react-router";
import { DemoBanner, ServiceBanner } from "./lib/demo";
import { useSession } from "./lib/session";
import { ThemeToggle } from "./lib/theme";

const link = ({ isActive }: { isActive: boolean }) =>
  `rounded-lg px-2 py-1 text-sm ${isActive ? "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200" : "hover:bg-slate-200 dark:hover:bg-slate-800"}`;

export function Layout() {
  const { passkey, signOut } = useSession();
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90">
        <nav className="mx-auto flex max-w-3xl flex-wrap items-center gap-1 px-4 py-2">
          <NavLink to="/" className="mr-2 flex items-center gap-2 font-bold">
            <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="h-6 w-6" /> Catraca
          </NavLink>
          <NavLink to="/" end className={link}>
            Events
          </NavLink>
          {passkey && (
            <>
              <NavLink to="/tickets" className={link}>
                My tickets
              </NavLink>
              <NavLink to="/money" className={link}>
                Balance
              </NavLink>
              <NavLink to="/organizer" className={link}>
                Organizer
              </NavLink>
            </>
          )}
          <span className="flex-1" />
          <ThemeToggle />
          {passkey ? (
            <button
              type="button"
              onClick={signOut}
              className="rounded-lg px-2 py-1 text-sm hover:bg-slate-200 dark:hover:bg-slate-800"
            >
              Sign out
            </button>
          ) : (
            <NavLink to="/signin" className={link}>
              Sign in
            </NavLink>
          )}
        </nav>
        <DemoBanner />
        <ServiceBanner />
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
    </div>
  );
}
