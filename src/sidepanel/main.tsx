import { render } from "preact";
import { App } from "../ui/App";
import { startDevReload } from "./dev-reload";
import "./styles.css";

render(<App />, document.getElementById("app")!);

if (import.meta.env.MODE === "development") startDevReload();
