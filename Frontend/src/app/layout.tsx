import type { Metadata } from "next";
import { ClientErrorReporter } from "../components/client-error-reporter";
import "./globals.css";
import "./prototype-art.css";
import "./territory-theme.css";
export const metadata: Metadata = {
  title: "Territorio Paysandú",
  description: "Consulta territorial y registro de consultas",
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="es-UY">
      <body>{children}<ClientErrorReporter /></body>
    </html>
  );
}
