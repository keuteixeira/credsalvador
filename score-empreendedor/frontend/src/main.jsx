import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import DesignSystemScreen from "./screens/DesignSystemScreen.jsx";
import AnalystScreen from "./screens/AnalystScreen.jsx";
import "./styles/global.css";

const params = new URLSearchParams(window.location.search);

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {/* /?design opens the living design system, /?analista the analyst view (admin login in the container). */}
    {params.has("design") ? <DesignSystemScreen /> : params.has("analista") ? <AnalystScreen /> : <App />}
  </React.StrictMode>
);
