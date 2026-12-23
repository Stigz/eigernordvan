import React, { useLayoutEffect, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import EntryShell from "./EntryShell.jsx";
import { getSavedLanguage, observeSiteLanguage, saveLanguage } from "./siteLanguage";
import "./index.css";

function LocalizedApp() {
  const [language, setLanguage] = useState(getSavedLanguage);
  const rootRef = useRef(null);

  useLayoutEffect(() => observeSiteLanguage(rootRef.current, language), [language]);

  const changeLanguage = (next) => {
    setLanguage(next);
    saveLanguage(next);
  };

  return (
    <div ref={rootRef}>
      <div className="language-switch" role="group" aria-label={language === "de" ? "Sprache wählen" : "Choose language"}>
        <span aria-hidden="true">{language === "de" ? "Sprache" : "Language"}</span>
        <button type="button" lang="de" aria-pressed={language === "de"} className={language === "de" ? "active" : ""} onClick={() => changeLanguage("de")}>DE</button>
        <button type="button" lang="en" aria-pressed={language === "en"} className={language === "en" ? "active" : ""} onClick={() => changeLanguage("en")}>EN</button>
      </div>
      <EntryShell language={language} />
    </div>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <LocalizedApp />
  </React.StrictMode>
);
