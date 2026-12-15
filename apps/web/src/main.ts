import { mountApp } from './app.js';
import './style.css';

const root = document.getElementById('app');

if (!root) {
  throw new Error('Root element #app was not found.');
}

void mountApp(root);
