import { getCatalogTrack, isCensoredReplacement } from "../../liberty-db/catalog";

export function hasReport(id: string | null): boolean {
  try {
    return !!id && localStorage.getItem("sl:censored:" + id) === "1";
  } catch {
    return false;
  }
}

export function trackCover(id: string | null, title: string, local?: string | null, official = false): HTMLElement {
  const box = document.createElement("div");
  box.className = "sl-cover";
  const entry = getCatalogTrack(id);
  const fallback = document.createElement("span");
  fallback.textContent = Array.from(title.trim())[0]?.toUpperCase() || "♪";
  box.append(fallback);
  const url = local || entry?.cover;
  if (url) {
    const image = document.createElement("img");
    image.loading = "lazy";
    image.decoding = "async";
    image.alt = "";
    image.referrerPolicy = "no-referrer";
    image.onerror = () => image.remove();
    image.src = url;
    box.append(image);
  }
  if (id) {
    const mark = document.createElement("button");
    mark.type = "button";
    const flagged = official && isCensoredReplacement(id);
    mark.className = "sl-pencil";
    if (flagged) mark.dataset.censored = "true";
    mark.textContent = "✎";
    const sync = () => {
      const confirmed = hasReport(id);
      mark.setAttribute("aria-pressed", String(confirmed));
      mark.title = confirmed ? "Цензура в Spotify отмечена вами. Снять отметку" :
        (entry?.catalogs.length ? `Каталоги замен — ${entry.catalogs.join(", ")}. ` : "") + "Отметить цензуру в Spotify";
      if (flagged) mark.title = "Хеш замены совпал с цензурированной записью. " + mark.title;
      mark.setAttribute("aria-label", mark.title);
    };
    sync();
    mark.onclick = () => {
      try {
        if (hasReport(id)) localStorage.removeItem("sl:censored:" + id);
        else localStorage.setItem("sl:censored:" + id, "1");
        sync();
        mark.dispatchEvent(new CustomEvent("sl-mark", { bubbles: true }));
      } catch {
        Spicetify.showNotification("Не удалось сохранить отметку", true);
      }
    };
    box.append(mark);
  }
  if (entry && official) box.title = entry.hash ? `Эталон · ${entry.hash}` : "У источника отсутствует файл";
  return box;
}
