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
