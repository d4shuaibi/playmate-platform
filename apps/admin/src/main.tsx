import { InteractionEffects } from "./InteractionEffects";
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import "antd/dist/reset.css";
import "./styles/tailwind.css";
import "./styles/console.css";
import "./styles/controls.css";
import "./styles/finishes.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <InteractionEffects />
      <App />
    </BrowserRouter>
  </React.StrictMode>
);
