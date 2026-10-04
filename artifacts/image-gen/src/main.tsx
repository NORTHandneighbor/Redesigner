import { createRoot } from 'react-dom/client';

import App from './App';
import { initAdminAuth } from './adminAuth';
import { initCustomerAppShell } from './customerAppShell';

import './index.css';
import './customerAppShell.css';

initCustomerAppShell();
initAdminAuth();

createRoot(document.getElementById('root')!).render(<App />);
