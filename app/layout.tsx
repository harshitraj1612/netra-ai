import type { Metadata } from 'next';
import './globals.css';
import './analysis.css';
export const metadata: Metadata = {title:'NETRA AI | Video intelligence',description:'Real video analysis and road safety screening',icons:{icon:{url:(process.env.NETRA_PAGES==='1'?'/netra-ai':'')+'/netra-icon.svg',type:'image/svg+xml'}}};
export default function RootLayout({children}:Readonly<{children:React.ReactNode}>){return <html lang="en"><body>{children}</body></html>}
