// The made-up cart page that gets commented on: one HTML string, drawn in a shadow root (and photographed for cart-phone.png).
// Each part that can be picked says its name in data-pick, as the real thing would read off its role and its words.
const SHOP = (() => {
  const leaf = {
    monstera: `<svg viewBox="0 0 80 80"><path d="M40 72V38" stroke="#0e3b25" stroke-width="3" fill="none"/><path d="M40 60C22 62 10 48 12 26c12-2 22 2 28 12 2-14 12-24 28-24 4 22-6 44-28 46Z" fill="#1f7a4a"/><path d="M14 38l14 3-15 4ZM22 52l10-5-5 9ZM67 28l-14 7 14 1ZM62 44l-12-1 9 8Z" fill="#cfe8d3"/><path d="M40 58C40 40 50 26 62 20M40 58C36 44 28 34 18 31" stroke="#0e3b25" stroke-width="1.6" fill="none"/></svg>`,
    pot: `<svg viewBox="0 0 80 80"><path d="M20 30h40l-5 34H25Z" fill="#c8562f"/><path d="M16 22h48v11H16Z" fill="#e0703f"/><path d="M55 33h5l-5 31h-6Z" fill="#a84322"/></svg>`,
    snake: `<svg viewBox="0 0 80 80"><path d="M34 60C26 40 28 24 32 8c7 16 9 34 6 52Z" fill="#2a6b52"/><path d="M42 60c-2-20 4-34 12-44 3 16 0 32-6 44Z" fill="#3f8f6b"/><path d="M28 60c-8-12-10-22-9-32 8 8 14 20 15 32Z" fill="#1d5440"/><path d="M50 60c4-10 9-16 15-20 0 9-4 15-9 20Z" fill="#1d5440"/><path d="M31 20l3 2M31 30l5 2M32 40l5 2M51 26l3 2M49 36l4 2" stroke="#d9e9a8" stroke-width="2"/><path d="M22 58h36l-4 15H26Z" fill="#20242b"/></svg>`,
    fiddle: `<svg viewBox="0 0 80 80"><path d="M40 74V20" stroke="#7a5a3c" stroke-width="3"/><g fill="#7f9b85"><ellipse cx="28" cy="26" rx="13" ry="9" transform="rotate(24 28 26)"/><ellipse cx="53" cy="22" rx="13" ry="9" transform="rotate(-28 53 22)"/><ellipse cx="26" cy="45" rx="13" ry="9" transform="rotate(18 26 45)"/><ellipse cx="55" cy="42" rx="13" ry="9" transform="rotate(-20 55 42)"/><ellipse cx="40" cy="11" rx="8" ry="11"/></g></svg>`,
  };
  const css = `
    :host { display: block; container-type: inline-size; color-scheme: light; }
    * { box-sizing: border-box; margin: 0; }
    .p { min-height: 100%; background: #fff; color: #10241a; font: 500 15px/1.4 Geist, system-ui, sans-serif; text-align: left; }
    .nav { display: flex; align-items: center; gap: 26px; padding: 18px 36px; background: #0f3d28; color: #e9f5ec; font-size: 14px; }
    .nav b { margin-right: auto; font: 700 21px/1 "Space Grotesk", Geist, sans-serif; letter-spacing: -.04em; }
    .in { display: grid; grid-template-columns: minmax(0, 1fr) 280px; gap: 12px 44px; padding: 30px 36px 40px; }
    h1 { font: 700 40px/1 "Space Grotesk", Geist, sans-serif; letter-spacing: -.045em; }
    .saved { justify-self: start; grid-column: 1; padding: 6px 11px; background: #ffe45c; font-size: 14px; font-weight: 600; }
    .foot > .saved { justify-self: auto; margin-top: 12px; text-align: center; }
    .lines { grid-column: 1; margin-top: 10px; border-top: 2px solid #10241a; }
    .l { display: grid; grid-template-columns: 76px minmax(0, 1fr) auto 72px; align-items: center; gap: 16px; padding: 14px 0; border-bottom: 1px solid #cfdad2; }
    .art { display: grid; place-items: center; width: 76px; height: 76px; background: #cfe8d3; }
    .art svg { width: 64px; height: 64px; }
    .art.b { background: #f6d9c6; } .art.c { background: #dfe6f5; } .art.d { background: #e8ebe8; }
    .n b { display: block; font-size: 16px; font-weight: 650; } .n span { color: #56685d; font-size: 14px; }
    .q { display: inline-flex; border: 1.5px solid #10241a; font-weight: 600; }
    .q i { display: grid; place-items: center; width: 30px; height: 30px; font-style: normal; }
    .pr { font-weight: 650; text-align: right; } .pr s { display: block; color: #7b8a81; font-size: 13px; font-weight: 500; }
    .off { color: #7b8a81; } .off .n span { color: inherit; }
    .foot { grid-column: 2; grid-row: 1 / span 3; align-self: start; padding: 20px; background: #eef4ef; }
    .foot p { display: flex; justify-content: space-between; padding: 5px 0; }
    .foot .t { margin-top: 8px; padding-top: 12px; border-top: 2px solid #10241a; font-size: 20px; font-weight: 700; letter-spacing: -.02em; }
    .go { display: block; width: 100%; margin-top: 14px; padding: 14px; border: 0; background: #e0562b; color: #fff; font: 650 16px/1.2 Geist, sans-serif; }
    @container (max-width: 820px) {
      .nav { gap: 18px; padding: 15px 18px; } .nav span.x { display: none; }
      .in { display: block; padding: 22px 18px 26px; } h1 { font-size: 32px; }
      .in > .saved { display: inline-block; margin-top: 12px; } .lines { margin-top: 16px; }
      .l { grid-template-columns: 60px minmax(0, 1fr) 54px; gap: 4px 12px; padding: 12px 0; }
      .art { grid-row: span 2; width: 60px; height: 60px; } .art svg { width: 50px; height: 50px; }
      .n { align-self: end; } .q { grid-column: 2; justify-self: start; } .q i { width: 26px; height: 24px; }
      .pr { grid-column: 3; grid-row: 1 / span 2; }
      .foot { margin-top: 18px; }
    }`;
  const line = (art, cls, name, size, n, price, was = "", off = false) => `<div class="l${off ? " off" : ""}" data-pick="${name}"><div class="art ${cls}">${leaf[art]}</div><div class="n"><b>${name}</b><span>${size}</span></div>${off ? "<span></span>" : `<div class="q" data-pick="How many: ${name}"><i>−</i><i>${n}</i><i>+</i></div>`}<div class="pr"${off ? "" : ` data-pick="Price: ${name}"`}>${was ? `<s>${was}</s>` : ""}${price}</div></div>`;
  // `low`: the saved note under the button, rather than under the heading.
  const html = (low = false) => {
    const saved = `<p class="saved" data-pick="Saved until February 5">Saved until February 5</p>`;
    return `<style>${css}</style><div class="p"><div class="nav" data-pick="Menu"><b>Fernhill</b><span class="x">Plants</span><span class="x">Pots</span><span class="x">Care</span><span>Cart (4)</span></div>
      <div class="in"><h1 data-pick="Your cart">Your cart</h1>${low ? "" : saved}
      <div class="lines">${line("monstera", "", "Monstera", "Medium, 60 cm", 1, "$48")}${line("pot", "b", "Terracotta pot", "20 cm", 2, "$28")}${line("snake", "c", "Snake plant", "Small, 35 cm", 1, "$32", "$29")}${line("fiddle", "d", "Fiddle-leaf fig", "Back soon", 0, "", "", true)}</div>
      <div class="foot" data-pick="Order summary"><p data-pick="Subtotal"><span>Subtotal</span><span>$108</span></p><p data-pick="Delivery"><span>Delivery</span><span>$9</span></p><p class="t" data-pick="Total"><span>Total</span><span>$117</span></p><button class="go" type="button" tabindex="-1" data-pick="Go to checkout">Go to checkout</button>${low ? saved : ""}</div></div></div>`;
  };
  return { html };
})();
