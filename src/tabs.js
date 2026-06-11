let codebaseModule = null;

document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', async () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tab}`));
    if (tab === 'codebase' && !codebaseModule) {
      codebaseModule = await import('./codebase-main.js');
      codebaseModule.activateCodebaseTab();
    }
  });
});
