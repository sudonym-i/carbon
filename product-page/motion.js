/*
 * Motion, ported from the two reference themes (Ashgrove's Motion.astro and
 * Polchiara's Motion.astro) and driven by the same data attributes:
 *   data-hero-image              the painting fades up on load
 *   data-split, data-ink         headings rise from a mask / letters settle from a blur
 *   data-reveal                  an element lifts in
 *   data-parallax                slow drift with the scroll
 * Entrances are shorter than in the themes: this page is about not waiting.
 * The themes' smooth scrolling (Lenis) is left out, as it delays the wheel.
 * Without this script, or with reduced motion, everything is simply visible.
 */
{
  gsap.registerPlugin(ScrollTrigger, SplitText);
  const all = (s) => gsap.utils.toArray(s);
  const ease = 'power3.out';
  const enter = (trigger, start = 'top 88%') => ({ trigger, start, once: true });
  const through = (trigger) => ({ trigger, start: 'clamp(top bottom)', end: 'clamp(bottom top)', scrub: true });

  gsap.matchMedia().add('(prefers-reduced-motion: no-preference)', () => {
    gsap.from('[data-hero-image]', { autoAlpha: 0, scale: 1.06, transformOrigin: 'center top', duration: 1.8, ease });

    all('[data-split]').forEach((el) =>
      SplitText.create(el, {
        type: 'lines,words',
        mask: 'lines',
        linesClass: 'ln',
        aria: 'none',
        autoSplit: true,
        onSplit: (self) => gsap.from(self.words, { yPercent: 150, duration: 0.9, ease: 'expo.out', stagger: 0.05, scrollTrigger: enter(el, 'top 92%') }),
      }),
    );
    all('[data-ink]').forEach((el) =>
      SplitText.create(el, {
        type: 'chars',
        aria: 'none',
        autoSplit: true,
        onSplit: (self) =>
          gsap.from(self.chars, { autoAlpha: 0, filter: 'blur(24px)', scale: 1.15, duration: 1.2, ease: 'power2.out', stagger: { each: 0.07, from: 'random' }, scrollTrigger: enter(el, 'top 95%') }),
      }),
    );

    all('[data-reveal]').forEach((el) => gsap.from(el, { y: 48, autoAlpha: 0, duration: 0.9, ease, scrollTrigger: enter(el) }));

    all('[data-parallax]').forEach((el) => {
      const by = Number(el.dataset.parallax);
      gsap.fromTo(el, { yPercent: -by }, { yPercent: by, ease: 'none', scrollTrigger: through(el.parentElement) });
    });
  });

  // Late images change the page's height.
  addEventListener('load', () => ScrollTrigger.refresh());
}
