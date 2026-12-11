/* Typetees theme: progressive enhancement for cart, product, search and navigation. */
(() => {
  const theme = window.theme || { routes: {}, strings: {} };
  const routes = theme.routes;
  const strings = theme.strings;

  const debounce = (fn, wait) => {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), wait);
    };
  };

  const parseHTML = (html) => new DOMParser().parseFromString(html, 'text/html');

  let toastTimer;
  const toast = (message, isError = false) => {
    const el = document.querySelector('[data-toast]');
    if (!el) return;
    el.textContent = message;
    el.classList.toggle('toast--error', isError);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3500);
  };

  /**
   * Swap regions marked with data-swap in the live page with the same regions
   * from freshly rendered section HTML (Section Rendering API).
   */
  const swapSections = (sections) => {
    if (!sections) return;
    Object.entries(sections).forEach(([id, html]) => {
      if (!html) return;
      const live = document.getElementById(`shopify-section-${id}`);
      if (!live) return;
      const doc = parseHTML(html);
      doc.querySelectorAll('[data-swap]').forEach((fresh) => {
        const name = fresh.getAttribute('data-swap');
        const target = live.querySelector(`[data-swap="${name}"]`);
        if (target) target.innerHTML = fresh.innerHTML;
      });
    });
  };

  const cartSectionIds = () =>
    Array.from(document.querySelectorAll('[data-cart-section]'))
      .map((el) => el.getAttribute('data-cart-section'))
      .filter(Boolean);

  const updateCartCount = async (count) => {
    let value = count;
    if (typeof value !== 'number') {
      try {
        const res = await fetch(`${routes.cart}.js`, { headers: { Accept: 'application/json' } });
        value = (await res.json()).item_count;
      } catch {
        return;
      }
    }
    document.querySelectorAll('[data-cart-count]').forEach((el) => {
      el.textContent = value > 99 ? '99+' : String(value);
      el.hidden = value === 0;
    });
  };

  const errorMessage = async (res) => {
    try {
      const data = await res.json();
      return data.description || data.message || strings.cartError;
    } catch {
      return strings.cartError;
    }
  };

  /* ---------------------------------------------------------------------- */
  /* Drawers (cart, mobile menu)                                            */
  /* ---------------------------------------------------------------------- */

  class ThemeDrawer extends HTMLElement {
    connectedCallback() {
      this.dialog = this.querySelector('dialog');
      if (!this.dialog) return;
      this.dialog.addEventListener('click', (e) => {
        if (e.target === this.dialog || e.target.closest('[data-drawer-close]')) this.close();
      });
      this.dialog.addEventListener('close', () => {
        this.opener?.focus?.();
      });
    }

    open(opener) {
      if (!this.dialog || this.dialog.open) return;
      this.opener = opener || document.activeElement;
      this.dialog.showModal();
    }

    close() {
      this.dialog?.close();
    }
  }
  customElements.define('theme-drawer', ThemeDrawer);

  document.addEventListener('click', (e) => {
    const opener = e.target.closest('[data-drawer-open]');
    if (!opener) return;
    const drawer = document.getElementById(opener.getAttribute('data-drawer-open'));
    if (!drawer || typeof drawer.open !== 'function') return;
    e.preventDefault();
    drawer.open(opener);
  });

  const openCartDrawer = () => {
    const drawer = document.getElementById('CartDrawer');
    if (drawer && typeof drawer.open === 'function') {
      drawer.open(document.querySelector('[data-drawer-open="CartDrawer"]'));
      return true;
    }
    return false;
  };

  /* ---------------------------------------------------------------------- */
  /* Quantity input                                                          */
  /* ---------------------------------------------------------------------- */

  class QuantityInput extends HTMLElement {
    connectedCallback() {
      this.input = this.querySelector('input');
      this.querySelectorAll('button[name]').forEach((btn) =>
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const previous = this.input.value;
          const step = Number(this.input.step) || 1;
          const min = Number(this.input.min) || 0;
          const max = this.input.max ? Number(this.input.max) : Infinity;
          const next = Number(this.input.value || 0) + (btn.name === 'plus' ? step : -step);
          this.input.value = String(Math.min(max, Math.max(min, next)));
          if (previous !== this.input.value) this.input.dispatchEvent(new Event('change', { bubbles: true }));
        }),
      );
    }
  }
  customElements.define('quantity-input', QuantityInput);

  /* ---------------------------------------------------------------------- */
  /* Cart lines (cart page and drawer)                                      */
  /* ---------------------------------------------------------------------- */

  class CartItems extends HTMLElement {
    connectedCallback() {
      this.addEventListener(
        'change',
        debounce((e) => {
          const input = e.target.closest('input[data-line]');
          if (input) this.updateLine(input.dataset.line, Number(input.value), input);
        }, 300),
      );
      this.addEventListener('click', (e) => {
        const remove = e.target.closest('[data-remove-line]');
        if (!remove) return;
        e.preventDefault();
        this.updateLine(remove.dataset.removeLine, 0, remove);
      });
    }

    async updateLine(line, quantity, source) {
      const row = source.closest('.cart-line');
      row?.setAttribute('aria-busy', 'true');
      try {
        const res = await fetch(routes.cartChange, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ line: Number(line), quantity, sections: cartSectionIds() }),
        });
        if (!res.ok) {
          const message = await errorMessage(res);
          row?.removeAttribute('aria-busy');
          const err = row?.querySelector('.cart-line__error');
          if (err) err.textContent = message;
          else toast(message, true);
          return;
        }
        const cart = await res.json();
        swapSections(cart.sections);
        updateCartCount(cart.item_count);
        const requested = cart.items?.[Number(line) - 1];
        if (quantity > 0 && requested && requested.quantity < quantity) toast(strings.quantityError, true);
      } catch {
        row?.removeAttribute('aria-busy');
        toast(strings.cartError, true);
      }
    }
  }
  customElements.define('cart-items', CartItems);

  class CartNote extends HTMLElement {
    connectedCallback() {
      const textarea = this.querySelector('textarea');
      textarea?.addEventListener(
        'input',
        debounce(() => {
          fetch(routes.cartUpdate, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ note: textarea.value }),
          }).catch(() => {});
        }, 500),
      );
    }
  }
  customElements.define('cart-note', CartNote);

  /* ---------------------------------------------------------------------- */
  /* Product form (AJAX add to cart)                                        */
  /* ---------------------------------------------------------------------- */

  class ProductForm extends HTMLElement {
    connectedCallback() {
      this.form = this.querySelector('form');
      this.error = this.querySelector('[data-form-error]');
      if (!this.form) return;
      // Bubble phase: app blocks (for example the design customizer) may intercept
      // in the capture phase first to save a design before the item is added.
      this.form.addEventListener('submit', (e) => this.onSubmit(e));
    }

    get button() {
      return this.querySelector('[type="submit"][name="add"]');
    }

    async onSubmit(e) {
      if (theme.cartType !== 'drawer' || !document.getElementById('CartDrawer')) return;
      e.preventDefault();
      if (this.button?.getAttribute('aria-busy') === 'true') return;
      this.setError('');
      this.button?.setAttribute('aria-busy', 'true');
      const body = new FormData(this.form);
      const sections = cartSectionIds();
      if (sections.length) body.append('sections', sections.join(','));
      body.append('sections_url', window.location.pathname);
      try {
        const res = await fetch(routes.cartAdd, {
          method: 'POST',
          headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          body,
        });
        if (!res.ok) {
          this.setError(await errorMessage(res));
          return;
        }
        const data = await res.json();
        swapSections(data.sections);
        updateCartCount();
        if (!openCartDrawer()) toast(strings.added);
        document.dispatchEvent(new CustomEvent('cart:added', { detail: data }));
      } catch {
        this.setError(strings.cartError);
      } finally {
        this.button?.removeAttribute('aria-busy');
      }
    }

    setError(message) {
      if (!this.error) {
        if (message) toast(message, true);
        return;
      }
      this.error.textContent = message;
      this.error.hidden = !message;
    }
  }
  customElements.define('product-form', ProductForm);

  /* ---------------------------------------------------------------------- */
  /* Variant picker                                                          */
  /* ---------------------------------------------------------------------- */

  class VariantPicker extends HTMLElement {
    connectedCallback() {
      this.variants = JSON.parse(this.querySelector('script[type="application/json"]')?.textContent || '[]');
      this.addEventListener('change', () => this.onChange());
    }

    selectedOptions() {
      return Array.from(this.querySelectorAll('[data-option]')).map((group) => {
        const checked = group.querySelector('input:checked');
        if (checked) return checked.value;
        return group.querySelector('select')?.value;
      });
    }

    onChange() {
      const options = this.selectedOptions();
      const variant = this.variants.find((v) => v.options.every((value, i) => value === options[i]));
      this.querySelectorAll('[data-option]').forEach((group, i) => {
        const label = group.querySelector('[data-option-value]');
        if (label) label.textContent = options[i] || '';
      });
      this.updateAvailability(options);

      const section = this.closest('[data-product-section]');
      const form = section?.querySelector('form[data-type="add-to-cart-form"]');
      const idInput = form?.querySelector('input[name="id"]');
      const button = form?.querySelector('[name="add"]');
      if (!variant) {
        if (button) {
          button.disabled = true;
          button.querySelector('span').textContent = strings.unavailable;
        }
        return;
      }
      if (idInput) {
        idInput.value = String(variant.id);
        idInput.setAttribute('value', String(variant.id));
      }
      const url = new URL(window.location.href);
      url.searchParams.set('variant', variant.id);
      window.history.replaceState({}, '', url);
      document.dispatchEvent(new CustomEvent('variant:change', { detail: { variant, sectionId: this.dataset.section } }));
      this.renderSection(variant, section);
    }

    updateAvailability(options) {
      this.querySelectorAll('[data-option]').forEach((group, index) => {
        group.querySelectorAll('input[type="radio"], option').forEach((el) => {
          const candidate = options.slice();
          candidate[index] = el.value;
          const available = this.variants.some((v) => v.available && v.options.every((value, i) => value === candidate[i]));
          el.toggleAttribute('data-unavailable', !available);
        });
      });
    }

    async renderSection(variant, section) {
      if (!section) return;
      const id = this.dataset.section;
      const url = `${this.dataset.url}?variant=${variant.id}&section_id=${id}`;
      try {
        const html = await (await fetch(url)).text();
        swapSections({ [id]: html });
        if (variant.featured_media) {
          section.querySelector(`[data-media-id="${variant.featured_media.id}"]`)?.dispatchEvent(new CustomEvent('media:select', { bubbles: true }));
        }
      } catch {
        /* keep current UI */
      }
    }
  }
  customElements.define('variant-picker', VariantPicker);

  /* ---------------------------------------------------------------------- */
  /* Product gallery                                                         */
  /* ---------------------------------------------------------------------- */

  class ProductGallery extends HTMLElement {
    connectedCallback() {
      this.track = this.querySelector('[data-gallery-track]');
      this.thumbs = Array.from(this.querySelectorAll('[data-thumb]'));
      this.thumbs.forEach((thumb) => thumb.addEventListener('click', () => this.select(thumb.dataset.thumb)));
      this.addEventListener('media:select', (e) => {
        const item = e.target.closest('[data-media-id]');
        if (item) this.select(item.dataset.mediaId);
      });
      this.track?.addEventListener(
        'scroll',
        debounce(() => {
          const items = Array.from(this.track.children);
          const index = Math.round(this.track.scrollLeft / Math.max(1, this.track.clientWidth));
          const current = items[index];
          if (current) this.markActive(current.dataset.mediaId);
        }, 80),
      );
    }

    select(mediaId) {
      const item = this.track?.querySelector(`[data-media-id="${mediaId}"]`);
      if (!item) return;
      this.track.scrollTo({ left: item.offsetLeft - this.track.offsetLeft, behavior: 'smooth' });
      this.markActive(mediaId);
    }

    markActive(mediaId) {
      this.thumbs.forEach((thumb) => thumb.setAttribute('aria-current', String(thumb.dataset.thumb === mediaId)));
    }
  }
  customElements.define('product-gallery', ProductGallery);

  /* ---------------------------------------------------------------------- */
  /* Predictive search                                                       */
  /* ---------------------------------------------------------------------- */

  class PredictiveSearch extends HTMLElement {
    connectedCallback() {
      this.input = this.querySelector('input[type="search"]');
      this.results = this.querySelector('[data-predictive-results]');
      this.status = this.querySelector('[data-predictive-status]');
      if (!this.input || !this.results || !routes.predictiveSearch) return;
      this.controller = null;
      this.input.addEventListener('input', debounce(() => this.search(), 250));
      this.input.addEventListener('keydown', (e) => this.onKeydown(e));
      this.input.addEventListener('focus', () => {
        if (this.input.value.trim()) this.open();
      });
      document.addEventListener('click', (e) => {
        if (!this.contains(e.target)) this.close();
      });
    }

    async search() {
      const q = this.input.value.trim();
      if (!q) {
        this.close();
        return;
      }
      this.controller?.abort();
      this.controller = new AbortController();
      this.setAttribute('loading', '');
      const params = new URLSearchParams({
        q,
        section_id: 'predictive-search',
        'resources[type]': 'product,collection,page,article',
        'resources[limit]': '4',
        'resources[options][unavailable_products]': 'last',
      });
      try {
        const res = await fetch(`${routes.predictiveSearch}?${params}`, { signal: this.controller.signal });
        if (!res.ok) throw new Error(String(res.status));
        const doc = parseHTML(await res.text());
        const content = doc.querySelector('[data-predictive-content]');
        this.results.innerHTML = content ? content.innerHTML : '';
        const count = this.results.querySelectorAll('[role="option"]').length;
        if (this.status) this.status.textContent = this.results.querySelector('[data-results-label]')?.textContent || String(count);
        this.open();
      } catch (err) {
        if (err.name !== 'AbortError') this.close();
      } finally {
        this.removeAttribute('loading');
      }
    }

    options() {
      return Array.from(this.results.querySelectorAll('[role="option"]'));
    }

    onKeydown(e) {
      if (e.key === 'Escape') {
        this.close();
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return;
      const options = this.options();
      if (!options.length) return;
      const current = options.findIndex((o) => o.getAttribute('aria-selected') === 'true');
      if (e.key === 'Enter') {
        if (current >= 0) {
          e.preventDefault();
          options[current].querySelector('a')?.click();
        }
        return;
      }
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? (current + 1) % options.length : (current - 1 + options.length) % options.length;
      options.forEach((o, i) => o.setAttribute('aria-selected', String(i === next)));
      this.input.setAttribute('aria-activedescendant', options[next].id);
      options[next].scrollIntoView({ block: 'nearest' });
    }

    open() {
      this.results.hidden = false;
      this.input.setAttribute('aria-expanded', 'true');
    }

    close() {
      this.results.hidden = true;
      this.input.setAttribute('aria-expanded', 'false');
      this.input.removeAttribute('aria-activedescendant');
    }
  }
  customElements.define('predictive-search', PredictiveSearch);

  /* ---------------------------------------------------------------------- */
  /* Header: mega menu disclosures and search toggle                         */
  /* ---------------------------------------------------------------------- */

  class HeaderMenu extends HTMLElement {
    connectedCallback() {
      this.items = Array.from(this.querySelectorAll('details[data-menu]'));
      const hover = window.matchMedia('(hover: hover) and (min-width: 990px)');
      this.items.forEach((details) => {
        details.addEventListener('toggle', () => {
          if (details.open) this.items.forEach((other) => other !== details && (other.open = false));
        });
        details.addEventListener('mouseenter', () => {
          if (hover.matches) details.open = true;
        });
        details.addEventListener('mouseleave', () => {
          if (hover.matches) details.open = false;
        });
        details.addEventListener('keydown', (e) => {
          if (e.key === 'Escape' && details.open) {
            details.open = false;
            details.querySelector('summary')?.focus();
          }
        });
      });
      document.addEventListener('click', (e) => {
        if (!this.contains(e.target)) this.items.forEach((d) => (d.open = false));
      });
    }
  }
  customElements.define('header-menu', HeaderMenu);

  class SearchToggle extends HTMLElement {
    connectedCallback() {
      const button = this.querySelector('button');
      const panel = document.getElementById(this.dataset.target);
      button?.addEventListener('click', () => {
        const expanded = button.getAttribute('aria-expanded') === 'true';
        button.setAttribute('aria-expanded', String(!expanded));
        if (panel) {
          panel.hidden = expanded;
          if (!expanded) panel.querySelector('input')?.focus();
        }
      });
    }
  }
  customElements.define('search-toggle', SearchToggle);

  /* ---------------------------------------------------------------------- */
  /* Collection filters and sorting                                          */
  /* ---------------------------------------------------------------------- */

  class FacetForm extends HTMLElement {
    connectedCallback() {
      this.form = this.querySelector('form');
      if (!this.form) return;
      this.form.addEventListener('change', debounce(() => this.apply(this.queryFromForm()), 400));
      this.form.addEventListener('submit', (e) => {
        e.preventDefault();
        this.apply(this.queryFromForm());
      });
      if (!FacetForm.listening) {
        FacetForm.listening = true;
        document.addEventListener('click', (e) => {
          const link = e.target.closest('a[data-facet-link]');
          const facets = link?.closest('[data-facets-root]')?.querySelector('facet-form');
          if (!link || !facets) return;
          e.preventDefault();
          facets.apply(new URL(link.href, window.location.origin).searchParams.toString());
        });
        window.addEventListener('popstate', () => {
          const current = document.querySelector('facet-form');
          if (current) current.apply(window.location.search.slice(1), false);
        });
      }
    }

    queryFromForm() {
      const params = new URLSearchParams();
      document.querySelectorAll(`form[data-facets="${this.dataset.section}"]`).forEach((form) => {
        new FormData(form).forEach((value, key) => {
          if (value === '') return;
          if (!params.getAll(key).includes(String(value))) params.append(key, String(value));
        });
      });
      return params.toString();
    }

    async apply(query, push = true) {
      const root = this.closest('[data-facets-root]');
      root?.setAttribute('aria-busy', 'true');
      const sectionId = this.dataset.section;
      const params = new URLSearchParams(query);
      params.set('section_id', sectionId);
      try {
        const html = await (await fetch(`${window.location.pathname}?${params}`)).text();
        swapSections({ [sectionId]: html });
        if (push) window.history.pushState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
      } catch {
        window.location.search = query;
      } finally {
        root?.removeAttribute('aria-busy');
      }
    }
  }
  customElements.define('facet-form', FacetForm);

  /* ---------------------------------------------------------------------- */
  /* Product recommendations                                                 */
  /* ---------------------------------------------------------------------- */

  class ProductRecommendations extends HTMLElement {
    connectedCallback() {
      const load = async () => {
        try {
          const html = await (await fetch(this.dataset.url)).text();
          const fresh = parseHTML(html).querySelector('product-recommendations');
          if (fresh && fresh.querySelector('.card')) this.innerHTML = fresh.innerHTML;
          else this.closest('.shopify-section')?.setAttribute('hidden', '');
        } catch {
          this.closest('.shopify-section')?.setAttribute('hidden', '');
        }
      };
      const io = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            io.disconnect();
            load();
          }
        },
        { rootMargin: '0px 0px 400px 0px' },
      );
      io.observe(this);
    }
  }
  customElements.define('product-recommendations', ProductRecommendations);

  /* ---------------------------------------------------------------------- */
  /* Share button                                                            */
  /* ---------------------------------------------------------------------- */

  class ShareButton extends HTMLElement {
    connectedCallback() {
      const button = this.querySelector('button');
      button?.addEventListener('click', async () => {
        const url = this.dataset.url || window.location.href;
        if (navigator.share) {
          try {
            await navigator.share({ title: document.title, url });
          } catch {
            /* dismissed */
          }
          return;
        }
        try {
          await navigator.clipboard.writeText(url);
          toast(this.dataset.copied || url);
        } catch {
          toast(url);
        }
      });
    }
  }
  customElements.define('share-button', ShareButton);

  /* Theme editor: keep drawers usable while editing. */
  document.addEventListener('shopify:section:select', (e) => {
    if (e.target.querySelector('#CartDrawer')) openCartDrawer();
  });
})();
