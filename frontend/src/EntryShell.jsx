import { useEffect, useState } from "react";
import App from "./App";
import BookingPanel from "./booking/BookingPanel";
import { entryRouteFromHash, isWorkspaceUnlocked, saveWorkspaceAccess } from "./entryNavigation";
import { saveReceiptSession, startReceiptSession } from "./receipts";
import VanPhoto from "./VanPhoto";
import "./entryShell.css";

const copy = {
  de: {
    start: "Start", booking: "Van buchen", logging: "Diesel & km erfassen", workspace: "Verwaltung",
    photo: "Der blaue Eigernordvan vor einem leuchtenden Abendhimmel", welcome: "Dein nächstes Van-Abenteuer beginnt hier.", intro: "Was möchtest du erledigen? Wähle den passenden Bereich – wir führen dich durch die nächsten Schritte.",
    bookText: "Prüfe freie Termine und den Preis. Danach kannst du den Van direkt buchen.",
    logText: "Gerade gefahren oder getankt? Erfasse Kilometerstand oder Tankbeleg in wenigen Schritten.",
    fullText: "Alle Buchungen, Abrechnungen und den Unterhalt des Vans verwalten.",
    bookAction: "Termine & Preis prüfen", logAction: "Eintrag starten", fullAction: "Verwaltung öffnen",
    open: "Ohne Passcode", protected: "Mit Passcode", hint: "Du kannst den Bereich jederzeit oben wechseln.",
    gateTitle: "Verwaltung öffnen", gateText: "Dieser Bereich ist für das Van-Team. Gib den gemeinsamen Passcode ein, um alle Funktionen zu öffnen.",
    passcode: "Passcode", unlock: "Öffnen", wrong: "Der Passcode stimmt nicht. Bitte nochmals versuchen.",
    back: "Zur Startseite", lock: "Sperren", team: "Für das Van-Team", bookKicker: "Für deine Reise", logKicker: "Nach der Fahrt oder beim Tanken",
  },
  en: {
    start: "Home", booking: "Book the van", logging: "Log fuel & km", workspace: "Management",
    photo: "The blue Eigernordvan in front of a glowing sunset sky", welcome: "Your next van adventure starts here.", intro: "What would you like to do? Choose a section and we’ll guide you through the next steps.",
    bookText: "Check available dates and the price. Then book the van directly.",
    logText: "Just driven or filled up? Record your odometer or fuel receipt in a few steps.",
    fullText: "Manage all bookings, shared accounts and van maintenance.",
    bookAction: "Check dates & price", logAction: "Start an entry", fullAction: "Open management",
    open: "No passcode needed", protected: "Passcode required", hint: "You can switch sections at any time using the navigation above.",
    gateTitle: "Open management", gateText: "This section is for the van team. Enter the shared passcode to open all features.",
    passcode: "Passcode", unlock: "Open", wrong: "That passcode isn’t correct. Please try again.",
    back: "Back to home", lock: "Lock", team: "For the van team", bookKicker: "For your trip", logKicker: "After driving or filling up",
  },
};

// This client-side gate is only a UI convenience. Do not publish the shared
// passcode in the source or bundle.
async function matchesPasscode(value) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(value.trim()), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2", hash: "SHA-256", iterations: 600000,
    salt: encoder.encode("81f29ce528b017e213da5c7d706f770c"),
  }, key, 256);
  const hex = Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return hex === "99a5bbc07164bb5e70f89c834bfa4515ed487d7b49aac5f1f36f7fd10fa50534";
}

function EntryIcon({ kind }) {
  return <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === "booking" ? <><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 11h18m-13 5h3"/></> : kind === "logging" ? <><path d="M4 20V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v15M3 20h13M7 7h5v4H7zM15 10h2a2 2 0 0 1 2 2v4a1 1 0 0 0 2 0V7l-3-3"/></> : <><rect x="4" y="10" width="16" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 6v1"/></>}
  </svg>;
}

export default function EntryShell({ language }) {
  const t = copy[language];
  const [route, setRoute] = useState(() => entryRouteFromHash(window.location.hash));
  const [unlocked, setUnlocked] = useState(isWorkspaceUnlocked);
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState(false);
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    const followHash = () => {
      setRoute(entryRouteFromHash(window.location.hash));
      setError(false);
      setPasscode("");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", followHash);
    return () => window.removeEventListener("hashchange", followHash);
  }, []);
  const unlock = async (event) => {
    event.preventDefault();
    if (opening) return;
    setOpening(true);
    if (!(await matchesPasscode(passcode))) { setError(true); setOpening(false); return; }
    // A receipt service outage must not block the existing ledger or booking tools.
    try { await startReceiptSession(import.meta.env.VITE_API_URL, passcode.trim()); }
    catch { saveReceiptSession(null); }
    setOpening(false);
    saveWorkspaceAccess(true);
    setUnlocked(true);
    setPasscode("");
    setError(false);
  };
  const lock = () => {
    saveReceiptSession(null);
    saveWorkspaceAccess(false);
    setUnlocked(false);
    window.location.hash = "start";
  };
  const choices = [
    { mode: "booking", hash: "book", title: t.booking, kicker: t.bookKicker, text: t.bookText, action: t.bookAction },
    { mode: "logging", hash: "log", title: t.logging, kicker: t.logKicker, text: t.logText, action: t.logAction },
    { mode: "workspace", hash: "workspace/km", title: t.workspace, kicker: t.team, text: t.fullText, action: t.fullAction },
  ];
  return <div className="entry-site">
    <header className="entry-header" data-no-translate>
      <a className="entry-brand" href="#start" aria-label={`Eigernordvan · ${t.start}`}><span className="entry-mountain" aria-hidden="true">△</span> eigernordvan</a>
      <nav className="entry-nav" aria-label={language === "de" ? "Bereich wählen" : "Choose section"}>
        <a href="#start" aria-current={route.mode === "start" ? "page" : undefined}>{t.start}</a>
        {choices.map((choice) => <a key={choice.mode} href={`#${choice.hash}`} aria-current={route.mode === choice.mode ? "page" : undefined}>{choice.title}</a>)}
      </nav>
      {unlocked && <button type="button" className="entry-lock" onClick={lock}>{t.lock}</button>}
    </header>
    {route.mode === "start" && <main className="entry-home" data-no-translate>
      <section className="entry-hero">
        <div className="entry-welcome"><p className="eyebrow">EIGERNORDVAN · SHARED ADVENTURES</p><h1>{t.welcome}</h1><p>{t.intro}</p></div>
        <VanPhoto alt={t.photo} sizes="(max-width: 680px) 100vw, 600px"/>
      </section>
      <div className="entry-choices">{choices.map((choice) => <a key={choice.mode} href={`#${choice.hash}`} className={`entry-choice entry-choice-${choice.mode}`}>
        <span className="entry-icon"><EntryIcon kind={choice.mode}/></span>
        <span className="entry-kicker">{choice.kicker}</span><h2>{choice.title}</h2><p>{choice.text}</p>
        <span className="entry-access">{choice.mode === "workspace" ? t.protected : t.open}</span>
        <span className="entry-action">{choice.action}<span aria-hidden="true">→</span></span>
      </a>)}</div>
      <p className="entry-hint">{t.hint}</p>
    </main>}
    {route.mode === "workspace" && !unlocked && <main className="entry-gate" data-no-translate>
      <section className="card"><span className="entry-icon"><EntryIcon kind="workspace"/></span><p className="eyebrow">{t.team}</p><h1>{t.gateTitle}</h1><p className="subtitle">{t.gateText}</p>
        <form className="form" onSubmit={unlock}><label className="field"><span>{t.passcode}</span><input type="password" value={passcode} onChange={(event) => { setPasscode(event.target.value); setError(false); }} autoFocus autoComplete="current-password" required aria-invalid={error} aria-describedby={error ? "passcode-error" : undefined}/></label>
          {error && <p className="status error" id="passcode-error" role="alert">{t.wrong}</p>}
          <button className="submit" type="submit" disabled={opening}>{opening ? "…" : t.unlock}</button>
        </form><a className="entry-back" href="#start">← {t.back}</a>
      </section>
    </main>}
    {route.mode === "booking" && <main className="entry-booking"><BookingPanel apiBaseUrl={import.meta.env.VITE_API_URL} photo={<VanPhoto alt={t.photo} sizes="(max-width: 1100px) 100vw, 400px"/>} /></main>}
    {(route.mode === "logging" || (route.mode === "workspace" && unlocked)) && <App key={route.mode} mode={route.mode} />}
  </div>;
}
