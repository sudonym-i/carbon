/*
 * Everything marked data-reveal that is still off screen lifts in as it is
 * scrolled to. Without this script, or with reduced motion, it is simply there.
 */
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const seen = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting, boundingClientRect } of entries) {
      if (isIntersecting || boundingClientRect.top < 0) {
        target.classList.remove('below');
        seen.unobserve(target);
      } else target.classList.add('below');
    }
  }, { rootMargin: '0px 0px -5%' });
  for (const el of document.querySelectorAll('[data-reveal]')) seen.observe(el);
}

/* The note to click in: like the app, it shows the markup only where the cursor is. */
const bits = [...document.querySelectorAll('.bit')];
const show = (bit) => {
  for (const el of bits) {
    el.classList.toggle('on', el === bit);
    el.setAttribute('aria-pressed', String(el === bit));
  }
};
for (const bit of bits) bit.addEventListener('click', () => show(bit));
show(document.querySelector('.bit.on'));
