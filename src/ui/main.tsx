import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { PRODUCT } from '../shared/product.js';
import './desktop.css';
import './interaction.css';

document.title = PRODUCT.name;
const root = document.getElementById('root');
if (root) createRoot(root).render(<StrictMode><App /></StrictMode>);
