/* Typetees customizer: live preview, and saves the design through the app proxy
 * before the product form submits, so the cart line carries a design id. */
(function () {
  "use strict";

  var SAVE_TIMEOUT_MS = 4000;

  function init(root) {
    if (root.dataset.typeteesReady) return;
    root.dataset.typeteesReady = "true";

    var form = root.closest("form") || document.querySelector('form[action*="/cart/add"]');
    var text = root.querySelector("[data-text]");
    var area = root.querySelector("[data-print-area]");
    var font = root.querySelector("[data-font]");
    var preview = root.querySelector("[data-preview]");
    var counter = root.querySelector("[data-counter]");
    var designId = root.querySelector("[data-design-id]");
    var errorEl = root.querySelector("[data-error]");
    var placeholder = preview.textContent;
    var max = Number(text.getAttribute("maxlength"));

    // Inputs rendered outside the product form still submit with it.
    if (form && !root.closest("form")) {
      if (!form.id) form.id = "typetees-product-form";
      root.querySelectorAll("input, select").forEach(function (el) {
        el.setAttribute("form", form.id);
      });
    }

    function selectedColor() {
      var checked = root.querySelector("[data-color]:checked");
      return checked ? checked.value : "";
    }

    function showError(message) {
      errorEl.textContent = message || "";
      errorEl.hidden = !message;
    }

    function render() {
      preview.textContent = text.value.trim() || placeholder;
      preview.style.fontFamily = "'" + font.value.replace(/'/g, "") + "', sans-serif";
      preview.style.color = selectedColor();
      counter.textContent = Array.from(text.value).length + "/" + max;
      // Any change invalidates a previously saved design.
      designId.value = "";
      designId.disabled = true;
      showError("");
    }

    root.addEventListener("input", render);
    root.addEventListener("change", render);
    render();

    if (!form) return;

    var resubmitting = false;
    form.addEventListener(
      "submit",
      function (event) {
        if (resubmitting) {
          resubmitting = false;
          return;
        }
        var value = text.value.trim();
        if (!value) {
          event.preventDefault();
          event.stopImmediatePropagation();
          showError("Enter your text before adding to cart.");
          text.focus();
          return;
        }
        if (designId.value || !root.dataset.proxyUrl) return;

        event.preventDefault();
        event.stopImmediatePropagation();
        var submitter = event.submitter;

        saveDesign({
          productId: root.dataset.productId,
          variantId: (form.querySelector('[name="id"]') || {}).value || "",
          text: value,
          printArea: area.value,
          font: font.value,
          color: selectedColor(),
        })
          .then(function (result) {
            if (result && result.errors) {
              var first = Object.keys(result.errors)[0];
              showError(result.errors[first]);
              return;
            }
            if (result && result.designId) {
              designId.value = result.designId;
              designId.disabled = false;
            }
            resubmit(submitter);
          })
          .catch(function () {
            // The proxy is optional: the visible properties still go to the cart.
            resubmit(submitter);
          });
      },
      true,
    );

    function resubmit(submitter) {
      resubmitting = true;
      if (typeof form.requestSubmit === "function") {
        form.requestSubmit(submitter && submitter.form === form ? submitter : undefined);
      } else {
        form.submit();
      }
    }

    function saveDesign(payload) {
      var controller = "AbortController" in window ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (controller) controller.abort();
      }, SAVE_TIMEOUT_MS);
      return fetch(root.dataset.proxyUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
        signal: controller ? controller.signal : undefined,
      })
        .then(function (res) {
          if (res.status === 422) return res.json();
          if (!res.ok) throw new Error("Design save failed: " + res.status);
          return res.json();
        })
        .finally(function () {
          clearTimeout(timer);
        });
    }
  }

  function initAll() {
    document.querySelectorAll("[data-typetees-customizer]").forEach(init);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initAll);
  } else {
    initAll();
  }
  // Re-init when the block is added or re-rendered in the theme editor.
  document.addEventListener("shopify:section:load", initAll);
  document.addEventListener("shopify:block:select", initAll);
})();
