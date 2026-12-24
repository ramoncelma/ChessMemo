import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./index.css";

// A page left open across a deploy may ask for a chunk that no longer exists.
// Reload once to pick up the new version.
window.addEventListener("vite:preloadError", (e) => {
  if (sessionStorage.getItem("chessmemo.reloaded")) return;
  sessionStorage.setItem("chessmemo.reloaded", "1");
  e.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
