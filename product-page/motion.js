/*
 * Motion, ported from the two reference themes (Ashgrove's Motion.astro and
 * Polchiara's Motion.astro) and driven by the same data attributes:
 *   data-hero, data-hero-image   play once on load
 *   data-shrink, data-zoom       a section shrinks away / a panel grows in, with the scroll
 *   data-split, data-ink         headings rise from a mask / letters settle from a blur
 *   data-reveal(-stagger)        an element / its children lift in
 *   data-unveil                  images open from below
 *   data-parallax, data-drift    slow drift with the scroll
 *   data-draw, data-spin, data-bars    rules draw in, ornaments spin in, bars fill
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
    gsap
      .timeline({ defaults: { ease, duration: 0.9 } })
      .from('[data-hero-image]', { scale: 1.12, duration: 1.8 }, 0)
      .from('[data-hero]', { y: 32, autoAlpha: 0, stagger: 0.07 }, 0);

    all('[data-shrink]').forEach((el) =>
      gsap.to(el, { scale: 0.9, autoAlpha: 0.4, transformOrigin: 'center top', ease: 'none', scrollTrigger: { trigger: el, start: 'top top', end: 'bottom top', scrub: true } }),
    );
    all('[data-zoom]').forEach((el) =>
      gsap.fromTo(el, { scale: 0.86 }, { scale: 1, ease: 'none', transformOrigin: 'center top', scrollTrigger: { trigger: el, start: 'top bottom', end: 'top 35%', scrub: true } }),
    );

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

    all('[data-reveal]').forEach((el) => gsap.from(el, { y: 40, autoAlpha: 0, duration: 0.8, ease, scrollTrigger: enter(el) }));
    all('[data-reveal-stagger]').forEach((el) => gsap.from(el.children, { y: 32, autoAlpha: 0, duration: 0.8, ease, stagger: 0.07, scrollTrigger: enter(el) }));
    all('[data-unveil]').forEach((el) =>
      gsap.fromTo(el, { clipPath: 'inset(100% 0% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 1.1, ease: 'expo.inOut', scrollTrigger: enter(el.parentElement) }),
    );
    all('[data-draw]').forEach((el) => gsap.from(el, { scaleX: 0, transformOrigin: el.dataset.draw || 'center', duration: 1.2, ease: 'expo.out', scrollTrigger: enter(el, 'top 95%') }));
    all('[data-bars] > *').forEach((el) => gsap.fromTo(el, { '--grow': 0 }, { '--grow': 1, duration: 1, ease: 'expo.out', scrollTrigger: enter(el) }));
    all('[data-spin]').forEach((el) => gsap.from(el, { rotate: -180, scale: 0, duration: 1.1, ease: 'back.out(1.6)', scrollTrigger: enter(el, 'top 95%') }));

    all('[data-parallax]').forEach((el) => {
      const by = Number(el.dataset.parallax);
      gsap.fromTo(el, { yPercent: -by }, { yPercent: by, ease: 'none', scrollTrigger: through(el.parentElement) });
    });
    if (innerWidth > 960) all('[data-drift]').forEach((el) => gsap.fromTo(el, { xPercent: Number(el.dataset.drift) }, { xPercent: 0, ease: 'none', scrollTrigger: { trigger: el, start: 'top bottom', end: 'top 30%', scrub: true } }));
  });

  // Late images change the page's height.
  addEventListener('load', () => ScrollTrigger.refresh());
}
