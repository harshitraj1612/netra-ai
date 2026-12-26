import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'Netra AI — Road safety operations', description: 'Netra AI control room demo. All detections and fleet telemetry are simulated.' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="en"><body>{children}</body></html>; }
