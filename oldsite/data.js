// The old app kept everything in the browser. If there are repertoires here, offer them as
// a backup file that chessremind.com can restore. Nothing is sent anywhere or deleted, and
// no token goes in the file.

const TEXT = {
  es: ["Este navegador tiene repertorios de la web antigua. Descárgalos y, en chessremind.com, ve a Ajustes → Cuentas → Restaurar copia.", "Descargar mis datos"],
  en: ["This browser has repertoires from the old site. Download them and, on chessremind.com, go to Settings → Accounts → Restore backup.", "Download my data"],
  ca: ["Aquest navegador té repertoris del web antic. Baixa'ls i, a chessremind.com, ves a Ajustos → Comptes → Restaura una còpia.", "Baixa les meves dades"],
  pt: ["Este navegador tem repertórios do site antigo. Descarrega-os e, em chessremind.com, vai a Ajustes → Contas → Restaurar cópia.", "Descarregar os meus dados"],
  fr: ["Ce navigateur contient des répertoires de l'ancien site. Téléchargez-les puis, sur chessremind.com, allez dans Réglages → Comptes → Restaurer une sauvegarde.", "Télécharger mes données"],
  de: ["Dieser Browser enthält Repertoires der alten Website. Lade sie herunter und öffne auf chessremind.com Einstellungen → Konten → Sicherung wiederherstellen.", "Meine Daten herunterladen"],
};

const KEYS = [
  "chessmemo.studies",
  "chessmemo.reviewlog",
  "chessmemo.lichessGames",
  "chessmemo.manualGames",
  "chessmemo.mastersCache.v2",
  "chessmemo.mastersCache.v3",
  "chessmemo.lichessCache.v1",
  "chessmemo.lichessCache.v2",
  "chessmemo.evalCache.v2",
];

// Undefined if the old app was never used here.
function readData() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("keyval-store");
    open.onupgradeneeded = () => open.transaction.abort(); // don't create it
    open.onerror = () => resolve(undefined);
    open.onsuccess = () => {
      const db = open.result;
      if (!db.objectStoreNames.contains("keyval")) return resolve(undefined);
      const tx = db.transaction("keyval");
      const requests = KEYS.map((k) => [k, tx.objectStore("keyval").get(k)]);
      tx.onerror = () => reject(tx.error);
      tx.oncomplete = () => {
        db.close();
        resolve(Object.fromEntries(requests.map(([k, r]) => [k, r.result]).filter(([, v]) => v)));
      };
    };
  });
}

function readSettings() {
  try {
    const { lichessToken: _, ...settings } = JSON.parse(localStorage.getItem("chessmemo.settings"));
    return settings;
  } catch {
    return undefined;
  }
}

async function download() {
  const backup = { v: 1, exportedAt: Date.now(), data: await readData(), settings: readSettings() };
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `chessremind-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

readData().then((data) => {
  if (!data?.["chessmemo.studies"]?.length) return;
  const lang = navigator.languages.map((l) => l.slice(0, 2)).find((l) => TEXT[l]) ?? "en";
  const [text, button] = TEXT[lang];
  document.getElementById("data").lang = lang;
  document.getElementById("text").textContent = text;
  document.getElementById("download").textContent = button;
  document.getElementById("download").addEventListener("click", download);
  document.getElementById("data").hidden = false;
});
