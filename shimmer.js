/* Video files are substantially heavier than their posters. Keep only the
   poster in the initial page load, then attach the source shortly before the
   video reaches the viewport. */
(() => {
  const videos = Array.from(document.querySelectorAll('video[data-src]'));
  if (!videos.length) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /* Phones take the lighter copy of a film where one is offered: a card 350px
     wide has no use for a 1280px film, and the weight is what the visitor
     waits for. */
  const narrow = window.matchMedia('(max-width: 700px)');
  /* A poster is the video's first frame, often a blank or loading screen.
     Under reduced motion it is all the visitor gets, so a video may name a
     finished screen to stand in its place. */
  if (reducedMotion) {
    videos.forEach((video) => {
      /* A video that waits for its poster picks the still up in show() below. */
      if (video.dataset.still && !video.dataset.poster) video.poster = video.dataset.still;
    });
  }
  const hydrate = (video) => {
    const src = (narrow.matches && video.dataset.srcNarrow) || video.dataset.src;
    if (!src) return;
    /* The autoplay attribute starts playback on its own once a source is
       attached, so skipping play() alone did nothing for reduced motion:
       drop the attribute first and the video stays on its poster. */
    if (reducedMotion) video.removeAttribute('autoplay');
    video.src = src;
    video.removeAttribute('data-src');
    video.removeAttribute('data-src-narrow');
    video.load();
    if (video.autoplay && !reducedMotion) {
      const playback = video.play();
      /* Low Power Mode refuses autoplay without touching reduced motion, and the
         visitor is left on the poster all the same. */
      if (playback && typeof playback.catch === 'function') playback.catch((error) => {
        if (error.name === 'NotAllowedError' && video.dataset.still) video.poster = video.dataset.still;
      });
    }
  };

  if (!('IntersectionObserver' in window)) {
    videos.forEach(hydrate);
    return;
  }

  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      hydrate(entry.target);
      observer.unobserve(entry.target);
    });
  }, { rootMargin: '160px 0px', threshold: 0.01 });

  videos.forEach((video) => observer.observe(video));

  /* The homepage opens on the cover, and its card films start a screen below.
     Fetched only when a card is 160px away, a film downloads while the visitor
     is already looking at its poster, and Safari starts a film only once it
     holds the whole file, so the poster hung for seconds on a phone (19 Dec
     2026). Films marked data-eager="1", "2", … are fetched in that order as
     soon as the page has loaded, one after another so they do not share the
     line; a visitor who reaches a card first still gets it from the observer
     above. Not under reduced motion, where the posters are the whole story,
     and not for a visitor who asked the browser to save data. */
  const eager = videos
    .filter((video) => video.dataset.eager)
    .sort((a, b) => Number(a.dataset.eager) - Number(b.dataset.eager));
  const connection = navigator.connection || {};
  const sparing = connection.saveData || /(^|-)2g$/.test(connection.effectiveType || '');
  if (eager.length && !reducedMotion && !sparing) {
    const warmed = eager.slice();
    const next = () => {
      const video = eager.shift();
      if (!video) return;
      if (!video.dataset.src) { next(); return; }
      let done = false;
      const advance = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        next();
      };
      /* Safari reports canplaythrough once the file is complete, Chrome once
         it expects to keep up; either way the next film waits its turn, but
         never longer than a slow line would make reasonable. */
      const timer = setTimeout(advance, 8000);
      video.addEventListener('canplaythrough', advance, { once: true });
      video.addEventListener('error', advance, { once: true });
      hydrate(video);
    };
    if (document.readyState === 'complete') next();
    else window.addEventListener('load', next, { once: true });

    /* A warmed-up film plays off screen, because Safari fetches a film only
       when it is playing; left alone it would be half-way through its loop
       by the time the visitor scrolls to it. So each film goes back to its
       first frame as its card comes into view: the visitor meets the film at
       its beginning, not in the middle (her wish, 19 Dec 2026). The same
       after the card has been out of view for a while; a card nudged a few
       pixels off the screen and back keeps playing. */
    const leftAt = new Map();
    const arrive = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const video = entry.target;
        if (!entry.isIntersecting) { leftAt.set(video, performance.now()); return; }
        const away = !leftAt.has(video) || performance.now() - leftAt.get(video) > 1500;
        if (away && video.currentTime > 0.25) {
          try { video.currentTime = 0; } catch (error) {}
        }
      });
    }, { threshold: 0.01 });
    warmed.forEach((video) => arrive.observe(video));
  }
})();

/* Posters wait as well. A poster attribute is fetched on page load wherever
   the video sits, and hooh-fill carries eleven of them, about 720 KB. Videos
   below the first screen keep theirs in data-poster until they are within a
   couple of screens of the viewport, well before their source is attached. */
(() => {
  const videos = Array.from(document.querySelectorAll('video[data-poster]'));
  if (!videos.length) return;

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const show = (video) => {
    video.poster = (reducedMotion && video.dataset.still) || video.dataset.poster;
    video.removeAttribute('data-poster');
  };

  if (!('IntersectionObserver' in window)) {
    videos.forEach(show);
    return;
  }

  /* A phone past the edge of a swipeable row is clipped, so it never intersects
     until it is swiped to and would stay blank in the meantime. Such a video
     waits for its row instead. */
  const boxOf = (video) => video.closest('.case__slider, .shots') || video;
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      videos.filter((video) => boxOf(video) === entry.target).forEach(show);
      observer.unobserve(entry.target);
    });
  }, { rootMargin: '1600px 0px' });

  new Set(videos.map(boxOf)).forEach((box) => observer.observe(box));
})();

/* Media blur-up (the Syno profile-cover pattern): a tiny (~1KB, base64)
   blurred placeholder sits under each big case image from the first paint,
   and the sharp file fades in over it once loaded. Replaces the old shimmer
   sweep. LQIP thumbs are 28px JPEGs baked in at build time (sips -Z 28).
   Applied only from JS, so visitors without JS see plain native loading. */
(() => {
  const LQIP = {
    "syno-desktop.webp":
      "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAHKADAAQAAAABAAAAEQAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAEQAcAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMABAQEBAQECAQECAsICAgLDwsLCwsPEg8PDw8PEhYSEhISEhIWFhYWFhYWFhsbGxsbGx8fHx8fIyMjIyMjIyMjI//bAEMBBQYGCQgJDwgIDyQZFBkkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJP/dAAQAAv/aAAwDAQACEQMRAD8A+i7nxDZaZrbWqJO8szBWOWaNctgYBOB17DpXdSvDAP3rgc4+pryi1m8ejxbdwzwQtp/nFoZMANs3AYPPXGTmvTpohOWaZFbjAGP4TjI+p9awpRkr80r/AC2N6s4NR5I2+e5b27hn+VQw5+ZMltrEZP51k3MkekzCWHczycPzkED+XJzWnaXK3cZmQEDOOa6lB2vY5XNXsnqf/9D7FPWlHSkPWlHSpKI37U+P7tMftT4/u1RPU//Z",
    "itab-desktop.webp":
      "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAHKADAAQAAAABAAAAFwAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAFwAcAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMABAQEBAQECAQECAsICAgLDwsLCwsPEg8PDw8PEhYSEhISEhIWFhYWFhYWFhsbGxsbGx8fHx8fIyMjIyMjIyMjI//bAEMBBQYGCQgJDwgIDyQZFBkkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJP/dAAQAAv/aAAwDAQACEQMRAD8A+4J5EtW+33UxjUAj5mwnP9fSp2uZ1fYEJ/Ef41j6/wCHrTxNbQ29y5CQuHIU9TgjB/OtWdbjzTsiLDjkNiklqNpJabla91u0sbgWl3JscqGxz0PHatMzyRfLkN3zzSR26tKJZEwdm3J5P0zUMy7GCegwM0K93clX6n//0PvKG3j8vJ/jwTVKYTJKRHCGXjnIrVh/1S/Son+8aAKCLdMQWhXk/wB6n3CKkmF9K0E6CqV3/rfwoA//2Q==",
    "itab-mobile.webp":
      "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAADaADAAQAAAABAAAAHAAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAHAANAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMABAQEBAQECAQECAsICAgLDwsLCwsPEg8PDw8PEhYSEhISEhIWFhYWFhYWFhsbGxsbGx8fHx8fIyMjIyMjIyMjI//bAEMBBQYGCQgJDwgIDyQZFBkkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJP/dAAQAAf/aAAwDAQACEQMRAD8A+2tT1K30mI3l7JtjJwBjJyegHNSaDqVprWmx61p7s0FyNybsg4HHQk45rz74h+G7/XbvT57LzmW3ky8aE7CCw5ZcgZAzg9a7bwhpJ0Lw1aaQST5CFctwepPP51Cb5rdDdxgqad/eP//Q+tZ/EPhu0v5YJ54i6uQ4aReCDzweR9K6bRdY0rVYn/suWORYzz5bA4J9cdKbrFpYwgSi3iLSE7iUGfrnrn3ratLa2giBt40j3AE7VAz+VZrnvra3z/zMkp3u3of/2Q==",
    "case-hero.webp":
      "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAHKADAAQAAAABAAAAEQAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAEQAcAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMABAQEBAQECAQECAsICAgLDwsLCwsPEg8PDw8PEhYSEhISEhIWFhYWFhYWFhsbGxsbGx8fHx8fIyMjIyMjIyMjI//bAEMBBQYGCQgJDwgIDyQZFBkkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJP/dAAQAAv/aAAwDAQACEQMRAD8A+rInCKRsDE9zXJ6i91f301pazSQi3MORAMt+8Zs5BHT5ccV1U01vZxefcuqKOMsQBk9Bk1y8d7891ftbSTRSGOBTEdr7wWGR7Df16UsxxCq/ulLlv1Tt+J5+Elfmm0nbRX11fkdXo6zNA0E5LPDI8ZY9TtY4J/CuiWD5a4bwdFd2Wp3WmXbNIzDzlMhyx5AIYjqQTXpCpKB822vlMRJp25182aywC9pKXR6/ef/Q9m+Ln/IpD/r4T+TVo/B7/kTV/wCu7/8AstZ3xc/5FIf9fCfyatH4Pf8AImr/ANd3/wDZa8nHfwvmfG4b/e5eiOjX/keYvo38hXpleZr/AMjzF9G/kK9Mr5XGfGvRH6B9mPof/9k=",
    "hooh-pdf-cover-final.jpg":
      "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAHKADAAQAAAABAAAADwAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8IAEQgADwAcAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAMCBAEFAAYHCAkKC//EAMMQAAEDAwIEAwQGBAcGBAgGcwECAAMRBBIhBTETIhAGQVEyFGFxIweBIJFCFaFSM7EkYjAWwXLRQ5I0ggjhU0AlYxc18JNzolBEsoPxJlQ2ZJR0wmDShKMYcOInRTdls1V1pJXDhfLTRnaA40dWZrQJChkaKCkqODk6SElKV1hZWmdoaWp3eHl6hoeIiYqQlpeYmZqgpaanqKmqsLW2t7i5usDExcbHyMnK0NTV1tfY2drg5OXm5+jp6vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAQIAAwQFBgcICQoL/8QAwxEAAgIBAwMDAgMFAgUCBASHAQACEQMQEiEEIDFBEwUwIjJRFEAGMyNhQhVxUjSBUCSRoUOxFgdiNVPw0SVgwUThcvEXgmM2cCZFVJInotIICQoYGRooKSo3ODk6RkdISUpVVldYWVpkZWZnaGlqc3R1dnd4eXqAg4SFhoeIiYqQk5SVlpeYmZqgo6SlpqeoqaqwsrO0tba3uLm6wMLDxMXGx8jJytDT1NXW19jZ2uDi4+Tl5ufo6ery8/T19vf4+fr/2wBDAAQEBAQEBAgEBAgLCAgICw8LCwsLDxIPDw8PDxIWEhISEhISFhYWFhYWFhYbGxsbGxsfHx8fHyMjIyMjIyMjIyP/2wBDAQUGBgkICQ8ICA8kGRQZJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCQkJCT/2gAMAwEAAhEDEQAAAXnUN3fs/H8436Bzvyf/2gAIAQEAAQUCELsbWCVqhBPu7SliRVu4CJY8X//aAAgBAxEBPwH4kw9+snr4/wAL1UduaYH5l//aAAgBAhEBPwHr5yOPhwZz7cb/ACf/2gAIAQEABj8CZTJ5as07laBV5+vb/8QAMxABAAMAAgICAgIDAQEAAAILAREAITFBUWFxgZGhscHw0RDh8SAwQFBgcICQoLDA0OD/2gAIAQEAAT8hvCfYU7CNa2dNElzPiiIxr+am/wD/2gAMAwEAAhEDEQAAEAwv/8QAMxEBAQEAAwABAgUFAQEAAQEJAQARITEQQVFhIHHwkYGhsdHB4fEwQFBgcICQoLDA0OD/2gAIAQMRAT8QEPgZ+Ymf4n4cAZ9OW//aAAgBAhEBPxD6Ajr+QMx1rj+1/9oACAEBAAE/EBeqVoYRBjJCo5lheIgOCGKM8VBVwoAJCEvXiWg/Qo5jVC8X/9k="
  };
  document.querySelectorAll('[data-shimmer]').forEach((box) => {
    /* Only the images this breakpoint actually shows. The iTAB card carries
       both its desktop shot and its phone and hides one of them depending on
       the width — and a `display:none` image is never fetched, so counting it
       here would leave the placeholder waiting for a load event that never
       comes, with the blurred thumb of the hidden shot sitting under the
       visible one for good. */
    const imgs = Array.from(box.querySelectorAll('img')).filter((img) => {
      const file = (img.getAttribute('src') || '').split('/').pop().split('?')[0];
      return LQIP[file] && getComputedStyle(img).display !== 'none';
    });
    if (!imgs.length) return;

    /* The placeholder is absolute, so the box has to be its containing block.
       Only boxes the stylesheet leaves `static` need help — but which ones
       those are changes with the breakpoint (the iTAB card and its case hero
       are absolute wide, static narrow). Writing the inline style once at load
       froze the narrow answer: an inline `relative` outranks every stylesheet
       rule, so widening the window past the breakpoint left the box without
       the `absolute` its layout is built on and collapsed it to zero height.
       Clearing the patch before re-reading asks the stylesheet fresh, so the
       box ends up exactly as a reload at this width would leave it. */
    const anchor = () => {
      box.style.position = '';
      if (getComputedStyle(box).position === 'static') {
        box.style.position = 'relative';
      }
    };
    anchor();
    /* Re-asked on resize, so crossing a breakpoint hands the box back to the
       stylesheet. The browser already caps `resize` at one event per frame and
       there are only ever a couple of these boxes per page, so it runs inline
       rather than behind a rAF — which would stall in a background tab. */
    window.addEventListener('resize', anchor);
    box.classList.add('bu');

    /* One placeholder per box, painted from the first covered image —
       it sits at z-index:-1 inside the box, under every real image. */
    const file = (imgs[0].getAttribute('src') || '').split('/').pop().split('?')[0];
    const ph = document.createElement('span');
    ph.className = 'bu-lqip';
    ph.style.backgroundImage = 'url("' + LQIP[file] + '")';
    box.insertBefore(ph, box.firstChild);

    /* When every image has revealed, fade the LQIP out (.bu-done) — kept
       under a partially-covering image it bleeds a soft gradient past the
       edges (the iTAB group is wider than its shots). */
    let left = imgs.length;
    const settle = () => {
      left -= 1;
      if (left === 0) setTimeout(() => box.classList.add('bu-done'), 650);
    };
    imgs.forEach((img) => {
      let settled = false;
      const reveal = () => {
        img.classList.add('bu-in');
        if (!settled) { settled = true; settle(); }
      };
      if (img.complete && img.naturalWidth) {
        img.classList.add('bu-full', 'bu-in'); // cached: no fade, no flash
        settled = true;
        settle();
      } else {
        img.classList.add('bu-full');
        img.addEventListener('load', reveal, { once: true });
        img.addEventListener('error', reveal, { once: true });
        setTimeout(reveal, 4000); // never let the blur stick
      }
    });
  });
})();
