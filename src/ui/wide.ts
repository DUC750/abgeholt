/** Ob neben der Seitenleiste Platz für eine Tabelle ist; darunter zeigen die Seiten dieselben Daten als Liste */
import { createSignal } from "solid-js";

const query = matchMedia("(min-width: 1100px)");
const [isWide, setIsWide] = createSignal(query.matches);
query.addEventListener("change", (event) => setIsWide(event.matches));

export { isWide };
