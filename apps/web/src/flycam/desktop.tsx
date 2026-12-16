import { createRoot } from 'react-dom/client';
import '@arco-design/web-react/dist/css/arco.css';
import '@openviet-framework/workbench/style.css';
import HostedFlycam from './HostedFlycam';
createRoot(document.getElementById('root')!).render(<HostedFlycam active />);
