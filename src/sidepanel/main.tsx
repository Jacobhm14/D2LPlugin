// First, so the stylesheets that components import can build on it.
import "./styles.css";
import { render } from "preact";
import { App } from "../ui/App";
import { rememberedTheme, showTheme } from "../ui/theme";
import { startDevReload } from "./dev-reload";

showTheme(rememberedTheme());
render(<App />, document.getElementById("app")!);

if (import.meta.env.MODE === "development") startDevReload();
