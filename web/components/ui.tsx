import { logoutAction } from "@/app/actions";
import { showPlate } from "@/lib/plate";
import { Refresh } from "./client";

export const Plate = ({ p }: { p: string }) => <span className="plate">{showPlate(p)}</span>;

const TABS = [["/park", "Park"], ["/parking", "My parking"], ["/pass", "Pass"], ["/cars", "Cars"]];
export function Phone({ tab, children }: { tab?: string; children: React.ReactNode }) {
  return (
    <div className="phone">
      <header className="brand"><a href="/">LotBuddy</a>{tab && <form action={logoutAction}><button>Log out</button></form>}</header>
      <main className="stack">{children}</main>
      {tab && <nav className="tabs">{TABS.map(([h, t]) => <a key={h} href={h} aria-current={h === tab ? "page" : undefined}>{t}</a>)}</nav>}
    </div>
  );
}
const ADMIN = [["/admin", "Live lots"], ["/admin/lots", "Lots and prices"], ["/admin/people", "People"]];
export function Admin({ tab, children }: { tab: string; children: React.ReactNode }) {
  return (
    <>
      <nav className="nav"><a href="/admin">LotBuddy</a>
        {ADMIN.map(([h, t]) => <a key={h} href={h} aria-current={h === tab ? "page" : undefined}>{t}</a>)}
        <form action={logoutAction}><button>Log out</button></form></nav>
      <Refresh />{children}
    </>
  );
}
