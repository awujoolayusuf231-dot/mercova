import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import AppExperience from './AppExperience';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppExperience><App /></AppExperience>
  </React.StrictMode>,
);
