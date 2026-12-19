// The customer "Write a review" page, served through the app proxy at https://{shop}/apps/reviews.
// Shopify renders it inside the store's theme layout, so header, footer, fonts and the theme's
// tokens (--color-primary etc.) come from the approved theme; fallbacks are the four v2.1 brand
// colours. All text from the server is inserted with textContent (never as HTML).

export function reviewPageLiquid() {
  return `{% raw %}
<style>
.ttrm{--ttrm-blue:var(--color-primary,#2457E6);--ttrm-ink:var(--color-foreground,#111318);--ttrm-lime:var(--color-accent,#C8F169);--ttrm-bg:var(--color-background,#FFFFFF);--ttrm-line:var(--color-border,rgba(17,19,24,.16));max-width:640px;margin:0 auto;padding:40px 16px 64px;color:var(--ttrm-ink);font-family:var(--font-body-family,"Be Vietnam Pro",system-ui,sans-serif)}
.ttrm h1{font-family:var(--font-heading-family,"Be Vietnam Pro",system-ui,sans-serif);font-weight:700;font-size:clamp(28px,5vw,36px);line-height:1.18;letter-spacing:-.02em;margin:0 0 8px}
.ttrm p{font-size:16px;line-height:1.6;margin:0 0 16px}
.ttrm h1:focus{outline:none}
.ttrm .ttrm-step{display:none}.ttrm .ttrm-step.is-active{display:block}
.ttrm label{display:block;font-weight:600;font-size:15px;margin:16px 0 6px}
.ttrm input[type=text],.ttrm input[type=email],.ttrm textarea{width:100%;box-sizing:border-box;min-height:48px;padding:12px 14px;font:inherit;font-size:16px;color:var(--ttrm-ink);background:var(--ttrm-bg);border:1.5px solid var(--ttrm-line);border-radius:12px}
.ttrm textarea{min-height:160px;resize:vertical}
.ttrm input:focus-visible,.ttrm textarea:focus-visible,.ttrm button:focus-visible{outline:3px solid var(--ttrm-blue);outline-offset:2px}
.ttrm .ttrm-help{font-size:14px;line-height:1.5;opacity:.8;margin:6px 0 0}
.ttrm .ttrm-btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:12px 24px;margin-top:24px;border:0;border-radius:999px;background:var(--ttrm-blue);color:#FFFFFF;font:inherit;font-weight:700;font-size:15px;cursor:pointer}
.ttrm .ttrm-btn:hover{filter:brightness(.92)}.ttrm .ttrm-btn:active{transform:translateY(1px)}
.ttrm .ttrm-btn[disabled]{opacity:.55;cursor:not-allowed}
.ttrm .ttrm-link{background:none;border:0;padding:8px 0;margin-top:12px;color:var(--ttrm-blue);font:inherit;font-weight:600;text-decoration:underline;cursor:pointer}
.ttrm .ttrm-msg{margin-top:16px;padding:12px 14px;border-radius:12px;border:1.5px solid var(--ttrm-ink);font-size:15px}
.ttrm .ttrm-msg[hidden]{display:none}
.ttrm .ttrm-msg.is-ok{background:var(--ttrm-lime);border-color:var(--ttrm-lime);color:#111318}
.ttrm .ttrm-products{list-style:none;padding:0;margin:16px 0 0;display:grid;gap:12px}
.ttrm .ttrm-product{display:flex;gap:12px;align-items:center;padding:12px;border:1.5px solid var(--ttrm-line);border-radius:16px}
.ttrm .ttrm-product img{width:64px;height:64px;object-fit:cover;border-radius:10px;flex:none;background:#FFFFFF}
.ttrm .ttrm-product .ttrm-pt{font-weight:600}.ttrm .ttrm-product .ttrm-pv,.ttrm .ttrm-product .ttrm-ps{font-size:14px;opacity:.8}
.ttrm .ttrm-product .ttrm-btn{margin:0 0 0 auto;padding:10px 18px;min-height:44px}
.ttrm fieldset{border:0;padding:0;margin:16px 0 0}
.ttrm legend{font-weight:600;font-size:15px;margin-bottom:6px}
.ttrm .ttrm-stars{display:flex;flex-direction:row-reverse;justify-content:flex-end;gap:4px}
.ttrm .ttrm-stars input{position:absolute;opacity:0;width:1px;height:1px}
.ttrm .ttrm-stars label{margin:0;font-size:36px;line-height:1;cursor:pointer;color:var(--ttrm-line);min-width:44px;text-align:center}
.ttrm .ttrm-stars input:checked~label,.ttrm .ttrm-stars label:hover,.ttrm .ttrm-stars label:hover~label{color:var(--ttrm-blue)}
.ttrm .ttrm-stars input:focus-visible+label{outline:3px solid var(--ttrm-blue);outline-offset:2px;border-radius:8px}
.ttrm .ttrm-count{font-size:13px;opacity:.75;text-align:right;margin-top:4px}
@media (prefers-reduced-motion:reduce){.ttrm *{transition:none!important}}
</style>
<div class="ttrm" id="ttrm">
  <section class="ttrm-step is-active" data-step="start" aria-labelledby="ttrm-h-start">
    <h1 id="ttrm-h-start">Write a review</h1>
    <p>Got your order? Tell us how it went. We'll email you a quick code to confirm it's your order.</p>
    <form id="ttrm-start" novalidate>
      <label for="ttrm-order">Order number</label>
      <input id="ttrm-order" name="orderNumber" type="text" inputmode="text" autocomplete="off" placeholder="#1001" required aria-describedby="ttrm-order-help">
      <p class="ttrm-help" id="ttrm-order-help">You'll find it in your order confirmation email.</p>
      <label for="ttrm-email">Email</label>
      <input id="ttrm-email" name="email" type="email" autocomplete="email" required aria-describedby="ttrm-email-help">
      <p class="ttrm-help" id="ttrm-email-help">The email you used for the order.</p>
      <button class="ttrm-btn" type="submit">Send my code</button>
    </form>
  </section>
  <section class="ttrm-step" data-step="code" aria-labelledby="ttrm-h-code">
    <h1 id="ttrm-h-code" tabindex="-1">Check your email</h1>
    <p id="ttrm-code-intro"></p>
    <form id="ttrm-code" novalidate>
      <label for="ttrm-otp">6-digit code</label>
      <input id="ttrm-otp" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" pattern="[0-9 ]*" required>
      <button class="ttrm-btn" type="submit">Verify</button>
    </form>
    <button class="ttrm-link" type="button" id="ttrm-resend">Send a new code</button>
  </section>
  <section class="ttrm-step" data-step="products" aria-labelledby="ttrm-h-products">
    <h1 id="ttrm-h-products" tabindex="-1">Pick a product to review</h1>
    <p id="ttrm-order-label"></p>
    <ul class="ttrm-products" id="ttrm-products"></ul>
  </section>
  <section class="ttrm-step" data-step="review" aria-labelledby="ttrm-h-review">
    <h1 id="ttrm-h-review" tabindex="-1">Your review</h1>
    <p id="ttrm-review-product"></p>
    <form id="ttrm-review" novalidate>
      <fieldset>
        <legend>Rating</legend>
        <div class="ttrm-stars">
          <input type="radio" name="rating" id="ttrm-r5" value="5"><label for="ttrm-r5" aria-label="5 stars">★</label>
          <input type="radio" name="rating" id="ttrm-r4" value="4"><label for="ttrm-r4" aria-label="4 stars">★</label>
          <input type="radio" name="rating" id="ttrm-r3" value="3"><label for="ttrm-r3" aria-label="3 stars">★</label>
          <input type="radio" name="rating" id="ttrm-r2" value="2"><label for="ttrm-r2" aria-label="2 stars">★</label>
          <input type="radio" name="rating" id="ttrm-r1" value="1"><label for="ttrm-r1" aria-label="1 star">★</label>
        </div>
      </fieldset>
      <label for="ttrm-content">Review</label>
      <textarea id="ttrm-content" name="content" maxlength="5000" required aria-describedby="ttrm-content-help ttrm-count"></textarea>
      <p class="ttrm-help" id="ttrm-content-help">What did you love? How's the print and quality? Your first name and last initial are shown with your review.</p>
      <div class="ttrm-count" id="ttrm-count" aria-live="polite">0 / 5000</div>
      <button class="ttrm-btn" type="submit">Submit review</button>
    </form>
    <button class="ttrm-link" type="button" id="ttrm-back">Back to products</button>
  </section>
  <section class="ttrm-step" data-step="done" aria-labelledby="ttrm-h-done">
    <h1 id="ttrm-h-done" tabindex="-1">Thanks!</h1>
    <p id="ttrm-done-text"></p>
    <button class="ttrm-btn" type="button" id="ttrm-more" hidden>Review another product</button>
  </section>
  <div class="ttrm-msg" id="ttrm-msg" role="status" aria-live="polite" hidden></div>
</div>
<script>
(function(){
  var base = (window.location.pathname.replace(/\\/+$/, "")) + "/api";
  var root = document.getElementById("ttrm");
  var msg = document.getElementById("ttrm-msg");
  var state = { verificationId: null, orderNumber: "", email: "", session: null, products: [], product: null };
  function $(id){ return document.getElementById(id); }
  function show(step){
    root.querySelectorAll(".ttrm-step").forEach(function(s){ s.classList.toggle("is-active", s.getAttribute("data-step") === step); });
    var h = root.querySelector('[data-step="' + step + '"] h1'); if (h && step !== "start") h.focus();
  }
  function note(text, ok){ msg.hidden = !text; msg.textContent = text || ""; msg.classList.toggle("is-ok", !!ok); }
  function busy(form, on){ form.querySelectorAll("button").forEach(function(b){ b.disabled = on; b.setAttribute("aria-busy", on ? "true" : "false"); }); }
  function post(path, body){
    return fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", "Accept": "application/json" }, credentials: "same-origin", body: JSON.stringify(body) })
      .then(function(r){ return r.json().catch(function(){ return { ok: false, message: "Something went wrong. Please try again." }; }); })
      .catch(function(){ return { ok: false, message: "You seem to be offline. Please try again." }; });
  }
  function start(){
    return post("/verify/start", { orderNumber: state.orderNumber, email: state.email }).then(function(r){
      if (!r.ok) { note(r.message); return false; }
      state.verificationId = r.verificationId;
      $("ttrm-code-intro").textContent = r.message;
      note(""); show("code"); $("ttrm-otp").value = ""; return true;
    });
  }
  $("ttrm-start").addEventListener("submit", function(e){
    e.preventDefault(); var f = e.currentTarget;
    state.orderNumber = $("ttrm-order").value.trim(); state.email = $("ttrm-email").value.trim();
    if (!state.orderNumber || !state.email) { note("Enter your order number and email."); return; }
    busy(f, true); start().then(function(){ busy(f, false); });
  });
  $("ttrm-resend").addEventListener("click", function(e){ var b = e.currentTarget; b.disabled = true; start().then(function(ok){ b.disabled = false; if (ok) note("If your details match, a new code is on its way.", true); }); });
  function renderProducts(){
    var list = $("ttrm-products"); list.textContent = "";
    var LABEL = { ELIGIBLE: "Ready to review", ALREADY_REVIEWED: "Already reviewed", NOT_FULFILLED: "Not delivered yet", FULLY_REFUNDED: "Refunded", ORDER_CANCELLED: "Order cancelled", ORDER_NOT_PAID: "Payment pending" };
    state.products.forEach(function(p){
      var li = document.createElement("li"); li.className = "ttrm-product";
      if (p.imageUrl) { var img = document.createElement("img"); img.src = p.imageUrl; img.alt = ""; img.loading = "lazy"; li.appendChild(img); }
      var box = document.createElement("div");
      var t = document.createElement("div"); t.className = "ttrm-pt"; t.textContent = p.title; box.appendChild(t);
      if (p.variantTitle) { var v = document.createElement("div"); v.className = "ttrm-pv"; v.textContent = p.variantTitle; box.appendChild(v); }
      var s = document.createElement("div"); s.className = "ttrm-ps"; s.textContent = LABEL[p.status] || "Can't be reviewed"; box.appendChild(s);
      li.appendChild(box);
      if (p.canReview) {
        var b = document.createElement("button"); b.type = "button"; b.className = "ttrm-btn"; b.textContent = "Review";
        b.setAttribute("aria-label", "Review " + p.title);
        b.addEventListener("click", function(){ state.product = p; $("ttrm-review-product").textContent = p.title + (p.variantTitle ? " · " + p.variantTitle : ""); $("ttrm-review").reset(); $("ttrm-count").textContent = "0 / 5000"; note(""); show("review"); });
        li.appendChild(b);
      }
      list.appendChild(li);
    });
  }
  $("ttrm-code").addEventListener("submit", function(e){
    e.preventDefault(); var f = e.currentTarget;
    busy(f, true);
    post("/verify/check", { verificationId: state.verificationId, code: $("ttrm-otp").value }).then(function(r){
      busy(f, false);
      if (!r.ok) { note(r.message); return; }
      state.session = r.sessionToken; state.products = r.products || [];
      $("ttrm-order-label").textContent = "Order " + r.orderName;
      note(""); renderProducts(); show("products");
    });
  });
  $("ttrm-content").addEventListener("input", function(e){ $("ttrm-count").textContent = Array.from(e.target.value).length + " / 5000"; });
  $("ttrm-back").addEventListener("click", function(){ note(""); show("products"); });
  $("ttrm-review").addEventListener("submit", function(e){
    e.preventDefault(); var f = e.currentTarget;
    var rating = (f.querySelector('input[name="rating"]:checked') || {}).value;
    var content = $("ttrm-content").value;
    if (!rating) { note("Choose a rating from 1 to 5 stars."); return; }
    if (!content.trim()) { note("Write your review."); return; }
    busy(f, true);
    post("/reviews", { sessionToken: state.session, productId: state.product.productId, rating: rating, content: content }).then(function(r){
      busy(f, false);
      if (!r.ok) { note(r.message); if (r.error === "session_expired") show("start"); return; }
      state.product.status = "ALREADY_REVIEWED"; state.product.canReview = false;
      $("ttrm-done-text").textContent = r.message;
      $("ttrm-more").hidden = !(r.remaining > 0);
      note(""); show("done");
    });
  });
  $("ttrm-more").addEventListener("click", function(){ renderProducts(); show("products"); });
})();
</script>
{% endraw %}`;
}
