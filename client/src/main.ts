import { mount } from 'svelte';
import './styles/main.scss';
import App from './App.svelte';
import { startWindowSync } from './lib/windowSync';

startWindowSync();

const app = mount(App, {
  target: document.getElementById('app')!,
});

export default app;
