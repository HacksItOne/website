'use strict';

const header = document.querySelector('.top');
const menu = document.querySelector('.menu-toggle');

if (header && menu) {
  menu.addEventListener('click', () => {
    const open = header.classList.toggle('nav-open');
    menu.setAttribute('aria-expanded', String(open));
  });

  document.querySelectorAll('#site-nav a, .acct a').forEach((link) => {
    link.addEventListener('click', () => {
      header.classList.remove('nav-open');
      menu.setAttribute('aria-expanded', 'false');
    });
  });
}

document.documentElement.classList.add('js-ready');
const revealItems = document.querySelectorAll('.intro, .services-section, .closing, .service-card, .news-card');
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver((entries, instance) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      entry.target.classList.add('is-visible');
      instance.unobserve(entry.target);
    });
  }, { threshold: 0.12 });
  revealItems.forEach((item, index) => {
    item.style.transitionDelay = `${Math.min(index * 70, 280)}ms`;
    observer.observe(item);
  });
} else {
  revealItems.forEach((item) => item.classList.add('is-visible'));
}

const slide = document.querySelector('.hero-slide-label');
if (slide) {
  let current = 1;
  window.setInterval(() => {
    current = current === 4 ? 1 : current + 1;
    slide.textContent = `0${current} / 04`;
  }, 4200);
}

document.querySelectorAll('input[type="password"]').forEach((input) => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pw-toggle';
  btn.textContent = 'Show';
  btn.setAttribute('aria-label', 'Show password');
  btn.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.textContent = show ? 'Hide' : 'Show';
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  });
  input.insertAdjacentElement('afterend', btn);
});

document.querySelectorAll('form[data-confirm]').forEach((form) => {
  form.addEventListener('submit', (e) => { if (!window.confirm(form.dataset.confirm)) e.preventDefault(); });
});

// Admin event posts: shrink the chosen photo to a JPEG (max 1200px wide) in the browser, then send it as a hidden form field.
document.querySelectorAll('input[type="file"][data-image-field]').forEach((input) => {
  const target = document.getElementById(input.dataset.imageField);
  const note = input.parentElement.querySelector('.image-note');
  const say = (t) => { if (note) note.textContent = t; };
  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    target.value = '';
    if (!file) return say('');
    if (!/^image\//.test(file.type)) { input.value = ''; return say('Please choose an image file (JPG, PNG or WebP).'); }
    const reader = new FileReader();
    reader.onerror = () => say('Could not read that file.');
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => say('Could not read that image.');
      img.onload = () => {
        const scale = Math.min(1, 1200 / img.width), canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale)); canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let q = 0.85, data = canvas.toDataURL('image/jpeg', q);
        while (data.length > 520000 && q > 0.4) { q -= 0.1; data = canvas.toDataURL('image/jpeg', q); }
        if (data.length > 520000) { input.value = ''; return say('That image is too large even after shrinking. Choose a smaller one.'); }
        target.value = data; say('Image ready (' + Math.round(data.length * 0.75 / 1024) + ' KB).');
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
});
