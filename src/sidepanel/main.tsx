import { render } from "preact";
import { App } from "../ui/App";
import { rememberedTheme, showTheme } from "../ui/theme";
import { startDevReload } from "./dev-reload";
import "./styles.css";

showTheme(rememberedTheme());
render(<App />, document.getElementById("app")!);

if (import.meta.env.MODE === "development") startDevReload();
