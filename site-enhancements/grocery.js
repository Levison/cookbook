/**
 * Mobile grocery list + weekly recipe plan for CookCLI static pages.
 *
 * Plan page: select whole recipes → add expanded ingredients to grocery.
 * Recipe page: add the whole recipe (or a pantry-filtered subset).
 * Grocery page: check off while shopping; sorted and grouped by aisle.conf order.
 * Duplicate ingredients (same name) combine into one line with summed quantities.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'cookbook-grocery-v1';
  var CHAPTER_LABELS = {
    appetizers: 'Appetizers',
    basics: 'Basics',
    breakfast: 'Breakfast',
    desserts: 'Desserts',
    mains: 'Mains',
    pizza: 'Pizza',
    soups: 'Soups'
  };

  function basePath() {
    var script = document.querySelector('script[src*="grocery.js"]');
    if (script && script.src) {
      try {
        var url = new URL(script.src, window.location.href);
        return url.pathname.replace(/\/static\/js\/grocery\.js$/, '') || '';
      } catch (e) {
        /* fall through */
      }
    }
    var link = document.querySelector('link[href*="/static/css/"]');
    if (link) {
      var href = link.getAttribute('href') || '';
      var idx = href.indexOf('/static/css/');
      if (idx >= 0) return href.slice(0, idx);
    }
    return '';
  }

  function groceryUrl() {
    return basePath() + '/grocery.html';
  }

  function planUrl() {
    return basePath() + '/plan.html';
  }

  function manifestUrl() {
    return basePath() + '/static/data/recipes-manifest.json';
  }

  function normalizeIngredientName(name) {
    return String(name || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
  }

  function ingredientKey(name) {
    return 'ingredient::' + normalizeIngredientName(name);
  }

  function parseFractionOrNumber(text) {
    var s = String(text || '').trim();
    var mixed = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
    if (mixed) {
      return parseInt(mixed[1], 10) + parseInt(mixed[2], 10) / parseInt(mixed[3], 10);
    }
    var frac = s.match(/^(\d+)\/(\d+)$/);
    if (frac) {
      return parseInt(frac[1], 10) / parseInt(frac[2], 10);
    }
    var n = parseFloat(s);
    return isNaN(n) ? null : n;
  }

  function parseQuantity(qtyStr) {
    if (!qtyStr || !String(qtyStr).trim()) return null;
    qtyStr = String(qtyStr).trim();
    if (/\d\s*-\s*\d/.test(qtyStr)) return { raw: qtyStr };
    var m = qtyStr.match(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)\s*(.*)$/);
    if (!m) return { raw: qtyStr };
    var amount = parseFractionOrNumber(m[1]);
    if (amount === null) return { raw: qtyStr };
    return { amount: amount, unit: (m[2] || '').trim().toLowerCase() };
  }

  function formatAmount(n) {
    if (!isFinite(n) || n < 0) return String(n);
    var whole = Math.floor(n + 1e-9);
    var frac = n - whole;
    var nice = [
      [0.25, '1/4'],
      [0.333, '1/3'],
      [0.5, '1/2'],
      [0.666, '2/3'],
      [0.75, '3/4']
    ];
    var i;
    for (i = 0; i < nice.length; i += 1) {
      if (Math.abs(frac - nice[i][0]) < 0.02) {
        if (whole === 0) return nice[i][1];
        return whole + ' ' + nice[i][1];
      }
    }
    if (Math.abs(frac) < 0.01) return String(whole);
    return String(Math.round(n * 100) / 100);
  }

  function scaleNumericToken(token, factor) {
    var n = parseFractionOrNumber(token);
    if (n === null) return token;
    return formatAmount(n * factor);
  }

  /** Scale a quantity string like "1/2 c", "4", or "4-5 cloves". */
  function scaleQuantityString(qtyStr, factor) {
    if (!qtyStr) return qtyStr;
    if (!isFinite(factor) || Math.abs(factor - 1) < 1e-9) return String(qtyStr).trim();
    qtyStr = String(qtyStr).trim();

    var range = qtyStr.match(
      /^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)\s*-\s*(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)(.*)$/
    );
    if (range) {
      return (
        scaleNumericToken(range[1], factor) +
        '-' +
        scaleNumericToken(range[2], factor) +
        range[3]
      ).trim();
    }

    var m = qtyStr.match(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)(.*)$/);
    if (!m) return qtyStr;
    return (scaleNumericToken(m[1], factor) + m[2]).trim();
  }

  function combineQuantityList(qtyList) {
    var byUnit = {};
    var raws = [];
    var seenRaw = {};

    qtyList.forEach(function (q) {
      if (!q) return;
      var parsed = parseQuantity(q);
      if (!parsed || parsed.raw) {
        if (!seenRaw[q]) {
          seenRaw[q] = true;
          raws.push(q);
        }
        return;
      }
      var key = parsed.unit || '__count__';
      byUnit[key] = (byUnit[key] || 0) + parsed.amount;
    });

    var parts = [];
    Object.keys(byUnit).forEach(function (key) {
      var unit = key === '__count__' ? '' : key;
      var text = formatAmount(byUnit[key]) + (unit ? ' ' + unit : '');
      parts.push(text.trim());
    });
    raws.forEach(function (r) {
      parts.push(r);
    });
    return parts.join(' + ');
  }

  function uniqueRecipeNames(contributions) {
    var names = [];
    var seen = {};
    contributions.forEach(function (c) {
      if (!c.recipe || seen[c.recipe]) return;
      seen[c.recipe] = true;
      names.push(c.recipe);
    });
    return names;
  }

  function migrateItem(item) {
    if (item.contributions && item.contributions.length) return item;
    return Object.assign({}, item, {
      contributions: [
        {
          recipe: item.recipe || '',
          recipePath: item.recipePath || '',
          recipeId: item.recipeId || '',
          quantity: item.quantity || ''
        }
      ]
    });
  }

  function recomputeCombinedItem(item) {
    item = migrateItem(item);
    item.id = ingredientKey(item.name);
    item.quantity = combineQuantityList(
      item.contributions.map(function (c) {
        return c.quantity;
      })
    );
    item.recipe = uniqueRecipeNames(item.contributions).join(', ');
    return item;
  }

  function normalizeCart(cart) {
    var byKey = {};
    cart.forEach(function (raw) {
      var item = recomputeCombinedItem(migrateItem(raw));
      var key = item.id;
      if (!byKey[key]) {
        byKey[key] = item;
        return;
      }
      var target = byKey[key];
      item.contributions.forEach(function (c) {
        var ck = (c.recipePath || c.recipe || '') + '::' + item.name;
        var exists = target.contributions.some(function (ec) {
          return (ec.recipePath || ec.recipe || '') + '::' + item.name === ck;
        });
        if (!exists) target.contributions.push(c);
      });
      if (!target.aisle && item.aisle) target.aisle = item.aisle;
      target.bought = target.bought && item.bought;
      target.addedAt = Math.min(target.addedAt || Date.now(), item.addedAt || Date.now());
      recomputeCombinedItem(target);
    });
    return Object.keys(byKey).map(function (key) {
      return byKey[key];
    });
  }

  function removeRecipeFromCart(cart, recipeName) {
    return normalizeCart(
      cart
        .map(function (item) {
          item = migrateItem(item);
          var contributions = item.contributions.filter(function (c) {
            return c.recipe !== recipeName;
          });
          if (!contributions.length) return null;
          return recomputeCombinedItem(Object.assign({}, item, { contributions: contributions }));
        })
        .filter(Boolean)
    );
  }

  function loadCart() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return normalizeCart(parsed);
    } catch (e) {
      return [];
    }
  }

  function saveCart(items) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeCart(items)));
    updateBadges();
  }

  function recipeTitle() {
    var h1 = document.querySelector('h1');
    return h1 ? h1.textContent.trim() : document.title.replace(/\s*-\s*Cook\s*$/, '');
  }

  function recipeKey() {
    return window.location.pathname;
  }

  function toast(message) {
    var el = document.getElementById('grocery-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'grocery-toast';
      el.className = 'grocery-toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add('is-visible');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () {
      el.classList.remove('is-visible');
    }, 2200);
  }

  function updateBadges() {
    var count = loadCart().filter(function (item) {
      return !item.bought;
    }).length;
    document.querySelectorAll('.grocery-badge').forEach(function (badge) {
      badge.textContent = String(count);
      badge.classList.toggle('is-visible', count > 0);
      badge.setAttribute('aria-label', count + ' grocery items');
    });
  }

  function makeNavPill(href, label, extraClass, active) {
    var a = document.createElement('a');
    a.href = href;
    a.className = 'nav-pill ' + (extraClass || '');
    if (active) a.classList.add('active');
    a.innerHTML = label;
    return a;
  }

  function ensureNavLink() {
    var path = window.location.pathname;
    var isGroceryPage = path.indexOf('/grocery') !== -1;
    var isPlanPage = path.indexOf('/plan') !== -1;

    if (!document.querySelector('a.grocery-plan-nav-link')) {
      var desktopRow = document.querySelector('nav a.nav-pill');
      if (desktopRow && desktopRow.parentElement) {
        var plan = makeNavPill(planUrl(), 'Plan', 'grocery-plan-nav-link', isPlanPage);
        desktopRow.parentElement.appendChild(plan);
      }

      var mobileRecipes = document.querySelector('#more-dropdown a[href*="index.html"]');
      if (mobileRecipes && mobileRecipes.parentElement) {
        var mPlan = document.createElement('a');
        mPlan.href = planUrl();
        mPlan.className =
          'grocery-plan-nav-link flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors font-semibold';
        mPlan.textContent = 'Plan';
        mobileRecipes.insertAdjacentElement('afterend', mPlan);
      }
    }

    if (!document.querySelector('a.grocery-nav-link')) {
      var desktopAnchor = document.querySelector('nav a.grocery-plan-nav-link') || document.querySelector('nav a.nav-pill');
      if (desktopAnchor && desktopAnchor.parentElement) {
        var grocery = makeNavPill(
          groceryUrl(),
          'Grocery <span class="grocery-badge" aria-hidden="true">0</span>',
          'grocery-nav-link',
          isGroceryPage
        );
        desktopAnchor.parentElement.appendChild(grocery);
      }

      var mobilePlan = document.querySelector('#more-dropdown a.grocery-plan-nav-link');
      var mobileRecipesLink = document.querySelector('#more-dropdown a[href*="index.html"]');
      var mobileInsertAfter = mobilePlan || mobileRecipesLink;
      if (mobileInsertAfter && mobileInsertAfter.parentElement) {
        var m = document.createElement('a');
        m.href = groceryUrl();
        m.className =
          'grocery-nav-link flex items-center gap-3 px-4 py-2.5 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors font-semibold';
        m.innerHTML = 'Grocery <span class="grocery-badge" aria-hidden="true">0</span>';
        mobileInsertAfter.insertAdjacentElement('afterend', m);
      }
    }

    updateBadges();
  }

  function findIngredientLists() {
    var heading = null;
    document.querySelectorAll('h2').forEach(function (h2) {
      if (/ingredients/i.test(h2.textContent || '')) heading = h2;
    });
    if (!heading) return { heading: null, lists: [] };

    var panel = heading.parentElement;
    if (!panel) return { heading: heading, lists: [] };

    var lists = [];
    var cookware = null;
    panel.querySelectorAll('h2').forEach(function (h2) {
      if (/cookware/i.test(h2.textContent || '')) cookware = h2;
    });

    panel.querySelectorAll('ul').forEach(function (ul) {
      if (ul.classList.contains('cookware-list')) return;
      if (cookware && !(ul.compareDocumentPosition(cookware) & Node.DOCUMENT_POSITION_FOLLOWING)) {
        return;
      }
      if (ul.querySelector(':scope > li span.font-medium')) lists.push(ul);
    });

    return { heading: heading, lists: lists, panel: panel };
  }

  function parseIngredientLi(li) {
    var nameEl = li.querySelector('span.font-medium');
    if (!nameEl) return null;
    var name = nameEl.textContent.trim();
    if (!name) return null;

    var qty = '';
    var qtyEl = li.querySelector('span.text-orange-700, span[class*="text-orange"]');
    if (qtyEl && qtyEl !== nameEl) {
      qty = qtyEl.textContent.replace(/\s+/g, ' ').trim();
    }

    return { name: name, quantity: qty };
  }

  function appendItemsToCart(selected) {
    if (!selected.length) {
      return { added: 0, skipped: 0 };
    }

    var cart = loadCart();
    var added = 0;

    selected.forEach(function (incoming) {
      incoming = recomputeCombinedItem(migrateItem(incoming));
      var key = incoming.id;
      var existing = null;
      var i;
      for (i = 0; i < cart.length; i += 1) {
        if (cart[i].id === key) {
          existing = cart[i];
          break;
        }
      }

      if (existing) {
        var newContribs = incoming.contributions.filter(function (nc) {
          var ck = (nc.recipePath || nc.recipe || '') + '::' + incoming.name;
          return !existing.contributions.some(function (ec) {
            return (ec.recipePath || ec.recipe || '') + '::' + incoming.name === ck;
          });
        });
        if (!newContribs.length) return;
        existing.contributions = existing.contributions.concat(newContribs);
        if (!existing.aisle && incoming.aisle) existing.aisle = incoming.aisle;
        recomputeCombinedItem(existing);
        added += newContribs.length;
        return;
      }

      cart.push(incoming);
      added += 1;
    });

    saveCart(cart);
    return { added: added, skipped: selected.length - added };
  }

  function cartItemFromIngredient(ing, recipeMeta) {
    var qty = ing.quantity || '';
    var aisle = ing.aisle || '';
    return recomputeCombinedItem({
      id: ingredientKey(ing.name),
      name: ing.name,
      quantity: qty,
      aisle: aisle,
      recipe: recipeMeta.title,
      recipePath: recipeMeta.path,
      recipeId: recipeMeta.id || '',
      bought: false,
      addedAt: Date.now(),
      contributions: [
        {
          recipe: recipeMeta.title,
          recipePath: recipeMeta.path,
          recipeId: recipeMeta.id || '',
          quantity: qty
        }
      ]
    });
  }

  function formatNutritionNumber(n, digits) {
    if (!isFinite(n)) return '—';
    if (digits === 0) return String(Math.round(n));
    var rounded = Math.round(n * Math.pow(10, digits)) / Math.pow(10, digits);
    return String(rounded);
  }

  function scaleNutritionBlock(perServing, factor) {
    var out = {};
    var keys = [
      'kcal',
      'fat_g',
      'sat_fat_g',
      'carbs_g',
      'fiber_g',
      'sugars_g',
      'protein_g',
      'sodium_mg'
    ];
    keys.forEach(function (k) {
      var v = Number((perServing && perServing[k]) || 0);
      out[k] = v * factor;
    });
    return out;
  }

  function renderNutritionPanel(host, recipe, servings) {
    if (!host || !recipe || !recipe.nutrition || !recipe.nutrition.perServing) return null;

    var baseServings = Number(recipe.nutrition.servings || recipe.servings) || 1;
    if (baseServings <= 0) baseServings = 1;
    servings = Number(servings);
    if (!isFinite(servings) || servings <= 0) servings = baseServings;
    // Per-serving macros stay constant when the recipe is scaled linearly.
    var n = recipe.nutrition.perServing;
    var batch = scaleNutritionBlock(n, servings);
    var cov = recipe.nutrition.coverage || {};
    var notes = [];
    if (cov.approx) notes.push('some ingredients use close USDA stand-ins');
    if (cov.unmatched && cov.unmatched.length) {
      notes.push(
        cov.unmatched.length +
          ' ingredient' +
          (cov.unmatched.length === 1 ? '' : 's') +
          ' not in the offline table'
      );
    }
    notes.push('estimates from ingredient totals; cooking losses not modeled');

    var panel = host.querySelector('.nutrition-panel');
    if (!panel) {
      panel = document.createElement('aside');
      panel.className = 'nutrition-panel';
      panel.setAttribute('aria-label', 'Nutrition facts');
      host.appendChild(panel);
    }

    panel.innerHTML =
      '<div class="nutrition-panel-head">' +
      '<h2 class="nutrition-title">Nutrition</h2>' +
      '<p class="nutrition-serving">Per serving' +
      (baseServings > 1 ? ' · recipe makes ' + baseServings : '') +
      '</p>' +
      '</div>' +
      '<dl class="nutrition-facts">' +
      '<div class="nutrition-row nutrition-row-cal"><dt>Calories</dt><dd>' +
      formatNutritionNumber(n.kcal, 0) +
      '</dd></div>' +
      '<div class="nutrition-row"><dt>Total Fat</dt><dd>' +
      formatNutritionNumber(n.fat_g, 1) +
      ' g</dd></div>' +
      '<div class="nutrition-row nutrition-indent"><dt>Saturated Fat</dt><dd>' +
      formatNutritionNumber(n.sat_fat_g, 1) +
      ' g</dd></div>' +
      '<div class="nutrition-row"><dt>Sodium</dt><dd>' +
      formatNutritionNumber(n.sodium_mg, 0) +
      ' mg</dd></div>' +
      '<div class="nutrition-row"><dt>Total Carbohydrate</dt><dd>' +
      formatNutritionNumber(n.carbs_g, 1) +
      ' g</dd></div>' +
      '<div class="nutrition-row nutrition-indent"><dt>Dietary Fiber</dt><dd>' +
      formatNutritionNumber(n.fiber_g, 1) +
      ' g</dd></div>' +
      '<div class="nutrition-row nutrition-indent"><dt>Total Sugars</dt><dd>' +
      formatNutritionNumber(n.sugars_g, 1) +
      ' g</dd></div>' +
      '<div class="nutrition-row"><dt>Protein</dt><dd>' +
      formatNutritionNumber(n.protein_g, 1) +
      ' g</dd></div>' +
      '</dl>' +
      '<p class="nutrition-batch">Whole dish at ' +
      servings +
      ' serving' +
      (Math.abs(servings - 1) < 1e-9 ? '' : 's') +
      ': <strong>' +
      formatNutritionNumber(batch.kcal, 0) +
      ' kcal</strong></p>' +
      '<p class="nutrition-note">' +
      notes.join(' · ') +
      '. Source: USDA SR Legacy (offline).</p>';

    return panel;
  }

  function findNutritionHost(found) {
    // Prefer placing after the grocery hint / ingredient section.
    var article = document.querySelector('article') || document.querySelector('main') || document.body;
    var existing = document.getElementById('nutrition-host');
    if (existing) return existing;
    var host = document.createElement('div');
    host.id = 'nutrition-host';
    host.className = 'nutrition-host';
    if (found && found.lists && found.lists.length) {
      var lastList = found.lists[found.lists.length - 1];
      lastList.insertAdjacentElement('afterend', host);
    } else {
      article.appendChild(host);
    }
    return host;
  }

  function enhanceRecipePage() {
    var found = findIngredientLists();
    if (!found.heading || !found.lists.length) return;

    var hint = document.createElement('p');
    hint.className = 'grocery-hint print:hidden';
    hint.innerHTML =
      'Add this whole recipe to your grocery list, or uncheck pantry staples first. ' +
      'To shop for several meals at once, use <a href="' +
      planUrl() +
      '">Plan</a>.';

    var toolbar = document.createElement('div');
    toolbar.className = 'grocery-toolbar print:hidden';
    toolbar.innerHTML =
      '<button type="button" class="grocery-primary" data-grocery-action="export">Add recipe to grocery</button>' +
      '<button type="button" data-grocery-action="all">Select all</button>' +
      '<button type="button" data-grocery-action="none">Select none</button>';

    found.heading.insertAdjacentElement('afterend', toolbar);
    toolbar.insertAdjacentElement('afterend', hint);

    found.lists.forEach(function (ul) {
      ul.querySelectorAll(':scope > li').forEach(function (li) {
        if (li.querySelector('.grocery-check')) return;
        var parsed = parseIngredientLi(li);
        if (!parsed) return;

        li.classList.add('grocery-ingredient-li');
        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.className = 'grocery-check';
        cb.checked = true;
        cb.setAttribute('aria-label', 'Include ' + parsed.name);
        cb.addEventListener('click', function (e) {
          e.stopPropagation();
        });
        cb.addEventListener('change', function () {
          li.classList.toggle('is-unchecked', !cb.checked);
        });
        li.insertBefore(cb, li.firstChild);
        li.addEventListener('click', function (e) {
          if (e.target === cb) return;
          cb.checked = !cb.checked;
          cb.dispatchEvent(new Event('change'));
        });
      });
    });

    toolbar.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-grocery-action]');
      if (!btn) return;
      var action = btn.getAttribute('data-grocery-action');
      var checks = document.querySelectorAll('.grocery-check');

      if (action === 'all') {
        checks.forEach(function (cb) {
          cb.checked = true;
          cb.dispatchEvent(new Event('change'));
        });
        return;
      }
      if (action === 'none') {
        checks.forEach(function (cb) {
          cb.checked = false;
          cb.dispatchEvent(new Event('change'));
        });
        return;
      }
      if (action === 'export') {
        exportCheckedFromPage();
      }
    });

    loadManifest()
      .then(function (data) {
        var recipe = findRecipeInManifest(data);
        if (!recipe) return;
        var nutritionHost = findNutritionHost(found);
        var servingsForNutrition = Number(recipe.servings) || 1;
        if (recipe.scaling) {
          enhanceRecipeScaling(found, recipe, toolbar, function (servings) {
            renderNutritionPanel(nutritionHost, recipe, servings);
          });
          var input = document.getElementById('recipe-servings');
          if (input) servingsForNutrition = Number(input.value) || servingsForNutrition;
        }
        renderNutritionPanel(nutritionHost, recipe, servingsForNutrition);
      })
      .catch(function () {
        /* manifest optional for grocery checkboxes */
      });
  }

  function findRecipeInManifest(manifest) {
    var path = decodeURIComponent(window.location.pathname || '');
    var recipes = (manifest && manifest.recipes) || [];
    var i;
    for (i = 0; i < recipes.length; i += 1) {
      var r = recipes[i];
      if (r.href) {
        var href = decodeURIComponent(r.href);
        if (path === href || path.endsWith(href) || href.endsWith(path)) return r;
      }
      if (r.cookPath) {
        var stem = r.cookPath.replace(/\.cook$/i, '');
        if (path.indexOf('/recipe/' + stem + '.html') !== -1) return r;
      }
    }
    return null;
  }

  function collectQtySpans(lists) {
    var spans = [];
    lists.forEach(function (ul) {
      ul.querySelectorAll(':scope > li').forEach(function (li) {
        var qtyEl = li.querySelector('span.text-orange-700, span[class*="text-orange"]');
        var nameEl = li.querySelector('span.font-medium');
        if (!qtyEl || qtyEl === nameEl) return;
        if (!qtyEl.getAttribute('data-base-qty')) {
          qtyEl.setAttribute('data-base-qty', qtyEl.textContent.replace(/\s+/g, ' ').trim());
        }
        spans.push(qtyEl);
      });
    });
    return spans;
  }

  /** Step mise-en-place lines like "all-purpose flour: 1/2 c," under each instruction. */
  function collectStepQtySpans() {
    var spans = [];
    document.querySelectorAll('div.border-l-2.border-orange-300 span.inline-block').forEach(function (span) {
      var text = span.textContent.replace(/\s+/g, ' ').trim();
      if (text.indexOf(':') === -1) return;
      if (!span.getAttribute('data-base-step-qty')) {
        span.setAttribute('data-base-step-qty', text);
      }
      spans.push(span);
    });
    return spans;
  }

  function scaleStepQtyText(text, factor) {
    var m = String(text || '').match(/^(.*?:\s*)(.+?)(,?)$/);
    if (!m) return text;
    return m[1] + scaleQuantityString(m[2].trim(), factor) + m[3];
  }

  function readServingsFromQuery(baseServings) {
    try {
      var params = new URLSearchParams(window.location.search);
      var raw = params.get('servings') || params.get('s');
      if (!raw) return null;
      var n = parseFloat(raw);
      if (!isFinite(n) || n <= 0) return null;
      return n;
    } catch (e) {
      return null;
    }
  }

  function writeServingsToQuery(servings) {
    try {
      var url = new URL(window.location.href);
      url.searchParams.set('servings', String(servings));
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    } catch (e) {
      /* ignore */
    }
  }

  function updateServingsPill(servings) {
    var pill = document.querySelector('.metadata-servings');
    if (!pill) return;
    if (!pill.getAttribute('data-base-label')) {
      pill.setAttribute('data-base-label', pill.textContent.trim());
    }
    var label = Number(servings) === 1 ? '1 serving' : servings + ' servings';
    pill.textContent = '👥 ' + label;
  }

  function scaleCookingModeData(factor) {
    var el = document.getElementById('cooking-mode-data');
    if (!el) return;
    if (!el.getAttribute('data-base-json')) {
      el.setAttribute('data-base-json', el.textContent);
    }
    try {
      var data = JSON.parse(el.getAttribute('data-base-json'));
      data.scale = factor;
      (data.sections || []).forEach(function (section) {
        (section.ingredients || []).forEach(function (ing) {
          if (ing.quantity != null && ing.quantity !== '') {
            ing.quantity = scaleQuantityString(String(ing.quantity), factor);
          }
        });
        (section.steps || []).forEach(function (step) {
          (step.ingredients || []).forEach(function (ing) {
            if (ing.quantity != null && ing.quantity !== '') {
              ing.quantity = scaleQuantityString(String(ing.quantity), factor);
            }
          });
        });
      });
      el.textContent = JSON.stringify(data);
    } catch (e) {
      /* leave original */
    }
  }

  function enhanceRecipeScaling(found, recipe, groceryToolbar, onServingsChange) {
    var baseServings = Number(recipe.servings) || 1;
    if (baseServings <= 0) baseServings = 1;

    var qtySpans = collectQtySpans(found.lists);
    var stepQtySpans = collectStepQtySpans();
    var currentServings = readServingsFromQuery(baseServings) || baseServings;

    var scaleBar = document.createElement('div');
    scaleBar.className = 'recipe-scale-bar print:hidden';
    scaleBar.innerHTML =
      '<span class="recipe-scale-label">Servings</span>' +
      '<div class="recipe-scale-controls" role="group" aria-label="Adjust servings">' +
      '<button type="button" class="recipe-scale-btn" data-scale="dec" aria-label="Fewer servings">−</button>' +
      '<input type="number" class="recipe-scale-input" id="recipe-servings" min="1" step="1" inputmode="numeric" />' +
      '<button type="button" class="recipe-scale-btn" data-scale="inc" aria-label="More servings">+</button>' +
      '</div>' +
      '<span class="recipe-scale-base">Base: ' +
      baseServings +
      '</span>';

    // Place scale controls directly under the Ingredients heading, above grocery toolbar
    found.heading.insertAdjacentElement('afterend', scaleBar);

    var input = scaleBar.querySelector('.recipe-scale-input');
    input.value = String(currentServings);

    // Hidden CookCLI-compatible scale multiplier for keyboard shortcuts (when enabled)
    var hiddenScale = document.getElementById('scale');
    if (!hiddenScale) {
      hiddenScale = document.createElement('input');
      hiddenScale.type = 'hidden';
      hiddenScale.id = 'scale';
      hiddenScale.min = '0.25';
      hiddenScale.max = '20';
      hiddenScale.step = '0.25';
      document.body.appendChild(hiddenScale);
    }

    function applyServings(servings, opts) {
      opts = opts || {};
      servings = Math.round(Number(servings) * 100) / 100;
      if (!isFinite(servings) || servings <= 0) servings = baseServings;
      // Prefer whole servings for the stepper UX
      if (Math.abs(servings - Math.round(servings)) < 1e-9) {
        servings = Math.round(servings);
      }
      if (servings < 1) servings = 1;

      currentServings = servings;
      input.value = String(servings);

      var factor = servings / baseServings;
      hiddenScale.value = String(Math.round(factor * 1000) / 1000);

      qtySpans.forEach(function (span) {
        var base = span.getAttribute('data-base-qty') || '';
        span.textContent = scaleQuantityString(base, factor);
      });

      stepQtySpans.forEach(function (span) {
        var base = span.getAttribute('data-base-step-qty') || '';
        span.textContent = scaleStepQtyText(base, factor);
      });

      updateServingsPill(servings);
      scaleCookingModeData(factor);
      if (typeof onServingsChange === 'function') onServingsChange(servings);

      if (!opts.skipUrl) writeServingsToQuery(servings);
    }

    scaleBar.addEventListener('click', function (e) {
      var btn = e.target.closest('button[data-scale]');
      if (!btn) return;
      var act = btn.getAttribute('data-scale');
      var next = currentServings + (act === 'inc' ? 1 : -1);
      applyServings(next);
    });

    input.addEventListener('change', function () {
      applyServings(input.value);
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyServings(input.value);
        input.blur();
      }
    });

    hiddenScale.addEventListener('change', function () {
      var factor = parseFloat(hiddenScale.value);
      if (!isFinite(factor) || factor <= 0) return;
      applyServings(baseServings * factor);
    });

    applyServings(currentServings, { skipUrl: !readServingsFromQuery(baseServings) });
  }

  function exportCheckedFromPage() {
    var title = recipeTitle();
    var key = recipeKey();

    function collectSelected(aisleByIngredient, recipe) {
      var selected = [];
      var recipeAisle = {};
      if (recipe && recipe.ingredients) {
        recipe.ingredients.forEach(function (ing) {
          if (ing && ing.name) {
            recipeAisle[normalizeIngredientName(ing.name)] = ing.aisle || '';
          }
        });
      }

      document.querySelectorAll('.grocery-ingredient-li').forEach(function (li) {
        var cb = li.querySelector('.grocery-check');
        if (!cb || !cb.checked) return;
        var parsed = parseIngredientLi(li);
        if (!parsed) return;
        var nameKey = normalizeIngredientName(parsed.name);
        parsed.aisle =
          recipeAisle[nameKey] || lookupAisle(parsed.name, aisleByIngredient || {}) || '';
        selected.push(
          cartItemFromIngredient(parsed, {
            title: title,
            path: key,
            id: (recipe && recipe.id) || ''
          })
        );
      });
      return selected;
    }

    function finish(selected) {
      if (!selected.length) {
        toast('Check at least one ingredient first');
        return;
      }

      var result = appendItemsToCart(selected);
      if (result.added === 0) {
        toast('Those items are already on your grocery list');
      } else {
        toast('Added ' + result.added + ' item' + (result.added === 1 ? '' : 's') + ' · open Grocery');
      }
    }

    loadManifest()
      .then(function (data) {
        var recipe = findRecipeInManifest(data);
        finish(collectSelected(data.aisleByIngredient || {}, recipe));
      })
      .catch(function () {
        finish(collectSelected({}, null));
      });
  }

  function formatPlainText(items, aisleOrder) {
    if (!items.length) return 'Grocery list is empty.';
    var lines = ['Grocery list', ''];
    var sorted = sortItemsForDisplay(items, aisleOrder);
    var byAisle = {};
    var aisleNames = [];

    sorted.forEach(function (entry) {
      var a = entry.item.aisle || 'other';
      if (!byAisle[a]) {
        byAisle[a] = [];
        aisleNames.push(a);
      }
      byAisle[a].push(entry.item);
    });

    var hasAisle = aisleNames.some(function (a) {
      return a && a !== 'other';
    });

    function pushItemLine(item) {
      var mark = item.bought ? '[x]' : '[ ]';
      var qty = item.quantity ? ' — ' + item.quantity : '';
      lines.push(mark + ' ' + item.name + qty);
    }

    if (hasAisle) {
      aisleNames.forEach(function (aisle) {
        lines.push(titleCaseAisle(aisle));
        byAisle[aisle].forEach(pushItemLine);
        lines.push('');
      });
    } else {
      sorted.forEach(function (entry) {
        pushItemLine(entry.item);
      });
    }

    return lines.join('\n').trim() + '\n';
  }

  function titleCaseAisle(aisle) {
    if (!aisle) return 'Other';
    return aisle.replace(/\b\w/g, function (c) {
      return c.toUpperCase();
    });
  }

  /**
   * Synchronous copy via execCommand. Must run inside the click handler —
   * Brave/iOS often drop user-activation once clipboard.writeText rejects.
   */
  function tryExecCommandCopy(text, existingEl) {
    var ta = existingEl;
    var created = false;
    if (!ta) {
      ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.setAttribute('aria-hidden', 'true');
      // Keep in-viewport with tiny opacity (iOS/Brave ignore off-screen / opacity:0).
      ta.style.cssText =
        'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;margin:0;' +
        'border:0;outline:none;box-shadow:none;background:transparent;opacity:0.01;' +
        'font-size:16px;z-index:-1;';
      document.body.appendChild(ta);
      created = true;
    }

    var prevRange = null;
    var selection = window.getSelection();
    if (selection && selection.rangeCount > 0) {
      prevRange = selection.getRangeAt(0);
    }

    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);

    var ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (err) {
      ok = false;
    }

    if (selection) {
      selection.removeAllRanges();
      if (prevRange) {
        try {
          selection.addRange(prevRange);
        } catch (e) {
          /* ignore */
        }
      }
    }
    if (created) document.body.removeChild(ta);
    return ok;
  }

  function copyText(text) {
    // Prefer sync path first so Brave mobile keeps the user gesture.
    if (tryExecCommandCopy(text)) {
      return Promise.resolve('exec');
    }

    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () {
        return 'clipboard';
      });
    }

    return Promise.reject(new Error('copy failed'));
  }

  function closeCopySheet() {
    var sheet = document.getElementById('grocery-copy-sheet');
    if (sheet) sheet.remove();
  }

  /** Last-resort UI when Brave/Shields block clipboard: select + long-press, or share text. */
  function showCopySheet(text) {
    closeCopySheet();

    var overlay = document.createElement('div');
    overlay.id = 'grocery-copy-sheet';
    overlay.className = 'grocery-copy-sheet';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Copy grocery list');

    var canShare =
      typeof navigator.share === 'function' &&
      (!navigator.canShare || navigator.canShare({ text: text }));

    overlay.innerHTML =
      '<div class="grocery-copy-sheet-panel">' +
      '<h2 class="grocery-copy-sheet-title">Copy list</h2>' +
      '<p class="grocery-copy-sheet-hint">' +
      'This browser blocked clipboard access. Tap <strong>Select all</strong>, then long-press → Copy. ' +
      (canShare ? 'Or use <strong>Share</strong> to send the list as plain text.' : '') +
      '</p>' +
      '<textarea class="grocery-copy-sheet-text" readonly rows="10"></textarea>' +
      '<div class="grocery-copy-sheet-actions">' +
      '<button type="button" class="grocery-primary" data-copy-act="select">Select all</button>' +
      '<button type="button" data-copy-act="retry">Try copy again</button>' +
      (canShare ? '<button type="button" data-copy-act="share">Share</button>' : '') +
      '<button type="button" data-copy-act="close">Done</button>' +
      '</div>' +
      '</div>';

    var ta = overlay.querySelector('.grocery-copy-sheet-text');
    ta.value = text;

    function selectAll() {
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
    }

    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) {
        closeCopySheet();
        return;
      }
      var btn = e.target.closest('button[data-copy-act]');
      if (!btn) return;
      var act = btn.getAttribute('data-copy-act');
      if (act === 'close') {
        closeCopySheet();
      } else if (act === 'select') {
        selectAll();
      } else if (act === 'retry') {
        selectAll();
        if (tryExecCommandCopy(text, ta)) {
          closeCopySheet();
          toast('List copied');
          return;
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(
            function () {
              closeCopySheet();
              toast('List copied');
            },
            function () {
              toast('Still blocked — long-press the text to copy');
              selectAll();
            }
          );
          return;
        }
        toast('Still blocked — long-press the text to copy');
      } else if (act === 'share') {
        navigator
          .share({ title: 'Grocery list', text: text })
          .then(function () {
            closeCopySheet();
          })
          .catch(function () {
            /* user cancelled */
          });
      }
    });

    document.body.appendChild(overlay);
    // Select after paint so mobile keyboards/selection UI can attach.
    setTimeout(selectAll, 50);
  }

  function copyListToClipboard(items, aisleOrder) {
    if (!items.length) {
      toast('Add items before copying');
      return;
    }

    var text = formatPlainText(items, aisleOrder);

    // Sync attempt happens here, still inside the click handler.
    copyText(text)
      .then(function () {
        toast('List copied');
      })
      .catch(function () {
        showCopySheet(text);
      });
  }

  /** Plain-text system share (no URL) — usually works on Brave when clipboard does not. */
  function shareListPlainText(items, aisleOrder) {
    if (!items.length) {
      toast('Add items before sharing');
      return;
    }
    var text = formatPlainText(items, aisleOrder);
    if (typeof navigator.share !== 'function') {
      copyListToClipboard(items, aisleOrder);
      return;
    }
    navigator
      .share({ title: 'Grocery list', text: text })
      .catch(function () {
        /* cancelled or blocked — fall back to copy sheet */
        showCopySheet(text);
      });
  }

  function canSharePlainText() {
    if (typeof navigator.share !== 'function') return false;
    try {
      if (navigator.canShare && !navigator.canShare({ text: 'x' })) return false;
    } catch (e) {
      return false;
    }
    return true;
  }

  function addManualItem(name, quantity, aisleByIngredient) {
    name = String(name || '').trim();
    if (!name) return 0;
    quantity = String(quantity || '').trim();
    var parts = splitManualGroceryItems(name, aisleByIngredient || {});
    var items = [];
    var i;
    var partQty;
    var partName;
    var stamp = Date.now();

    if (!parts.length) parts = [name];

    for (i = 0; i < parts.length; i += 1) {
      partName = parts[i];
      partQty = parts.length === 1 ? quantity : '';
      items.push(
        recomputeCombinedItem({
          id: ingredientKey(partName),
          name: partName,
          quantity: partQty,
          aisle: lookupAisle(partName, aisleByIngredient || {}),
          recipe: '',
          recipePath: '',
          recipeId: '',
          bought: false,
          addedAt: stamp,
          contributions: [
            {
              recipe: '',
              recipePath: 'manual:' + stamp + ':' + i,
              recipeId: '',
              quantity: partQty
            }
          ]
        })
      );
    }

    appendItemsToCart(items);
    return parts.length;
  }

  var LOOKUP_STOPWORDS = {
    a: true,
    an: true,
    the: true,
    some: true,
    of: true
  };

  var LOOKUP_MODIFIERS = {
    fresh: true,
    frozen: true,
    dried: true,
    organic: true,
    raw: true,
    ripe: true,
    large: true,
    small: true,
    medium: true,
    whole: true,
    chopped: true,
    diced: true,
    sliced: true,
    shredded: true,
    grated: true,
    minced: true
  };

  var QTY_UNITS =
    'lbs?|pounds?|oz|ounces?|g|grams?|kg|c|cups?|tbsp|tbsps?|tablespoons?|tsp|tsps?|teaspoons?|ml|l|liters?|litres?|packs?|packages?|pk|bunche?s?|cans?|bags?|dozen|ct|count|heads?|cloves?|stalks?|sticks?';

  var aisleIndexCache = { source: null, index: null, keys: null };

  function normalizeLookupName(name) {
    return String(name || '')
      .trim()
      .toLowerCase()
      .replace(/ñ/g, 'n')
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function stripQuantityFromName(name) {
    var key = normalizeLookupName(name);
    var leading = new RegExp(
      '^(\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+(?:\\.\\d+)?)\\s*(?:' + QTY_UNITS + ')?\\s+'
    );
    var trailing = new RegExp(
      '\\s+(\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+(?:\\.\\d+)?)\\s*(?:' + QTY_UNITS + ')?$'
    );
    key = key.replace(leading, '').replace(trailing, '').trim();
    return key;
  }

  function singularizeWord(word) {
    if (!word || word.length <= 3) return word;
    if (/(ss|us|is|ous)$/.test(word)) return word;
    if (/ies$/.test(word) && word.length > 4) return word.slice(0, -3) + 'y';
    if (/(ches|shes|xes|zes|ses)$/.test(word)) return word.slice(0, -2);
    if (/oes$/.test(word) && word.length > 4) return word.slice(0, -2);
    if (/s$/.test(word) && !/ss$/.test(word)) return word.slice(0, -1);
    return word;
  }

  function pluralizeWord(word) {
    if (!word || word.length <= 2) return word;
    if (/(s|x|z|ch|sh)$/.test(word)) return word + 'es';
    if (/[^aeiou]y$/.test(word)) return word.slice(0, -1) + 'ies';
    if (/o$/.test(word) && /(potato|tomato|hero)$/.test(word)) return word + 'es';
    return word + 's';
  }

  function mapPhraseTokens(phrase, mapper) {
    var tokens = phrase.split(' ');
    if (!tokens.length) return phrase;
    tokens[tokens.length - 1] = mapper(tokens[tokens.length - 1]);
    return tokens.join(' ');
  }

  function numberVariants(phrase) {
    var variants = [];
    var singular = mapPhraseTokens(phrase, singularizeWord);
    var plural = mapPhraseTokens(phrase, pluralizeWord);
    if (singular && singular !== phrase) variants.push(singular);
    if (plural && plural !== phrase) variants.push(plural);
    return variants;
  }

  function stripLookupModifiers(phrase) {
    var tokens = phrase.split(' ').filter(function (token) {
      return token && !LOOKUP_STOPWORDS[token];
    });
    while (tokens.length > 1 && LOOKUP_MODIFIERS[tokens[0]]) {
      tokens.shift();
    }
    return tokens.join(' ');
  }

  function buildAisleIndex(aisleByIngredient) {
    var index = {};
    var keys = [];
    var key;
    var aisle;
    var variants;
    var i;
    var variant;

    if (aisleIndexCache.source === aisleByIngredient && aisleIndexCache.index) {
      return aisleIndexCache;
    }

    for (key in aisleByIngredient) {
      if (!Object.prototype.hasOwnProperty.call(aisleByIngredient, key)) continue;
      aisle = aisleByIngredient[key];
      if (!key || !aisle) continue;
      index[key] = aisle;
      keys.push(key);
    }

    for (i = 0; i < keys.length; i += 1) {
      key = keys[i];
      aisle = index[key];
      variants = numberVariants(key);
      variants.push(stripLookupModifiers(key));
      variants = variants.concat(numberVariants(stripLookupModifiers(key)));
      for (variant = 0; variant < variants.length; variant += 1) {
        if (variants[variant] && !index[variants[variant]]) {
          index[variants[variant]] = aisle;
        }
      }
    }

    aisleIndexCache = { source: aisleByIngredient, index: index, keys: keys };
    return aisleIndexCache;
  }

  function lookupExactOrVariant(key, index) {
    var variants;
    var i;
    if (!key) return '';
    if (index[key]) return index[key];
    variants = numberVariants(key);
    for (i = 0; i < variants.length; i += 1) {
      if (index[variants[i]]) return index[variants[i]];
    }
    return '';
  }

  function tokensContain(haystack, needle) {
    var i;
    var j;
    if (!needle.length || needle.length > haystack.length) return false;
    for (i = 0; i <= haystack.length - needle.length; i += 1) {
      for (j = 0; j < needle.length; j += 1) {
        if (haystack[i + j] !== needle[j]) break;
      }
      if (j === needle.length) return true;
    }
    return false;
  }

  function catalogNameFitsQuery(queryTokens, catalogTokens) {
    var i;
    var j;
    var leftover;
    if (tokensContain(catalogTokens, queryTokens)) return true;
    if (!tokensContain(queryTokens, catalogTokens)) return false;
    for (i = 0; i <= queryTokens.length - catalogTokens.length; i += 1) {
      for (j = 0; j < catalogTokens.length; j += 1) {
        if (queryTokens[i + j] !== catalogTokens[j]) break;
      }
      if (j !== catalogTokens.length) continue;
      leftover = queryTokens.slice(0, i).concat(queryTokens.slice(i + catalogTokens.length));
      if (
        leftover.every(function (token) {
          return LOOKUP_MODIFIERS[token] || LOOKUP_STOPWORDS[token];
        })
      ) {
        return true;
      }
    }
    return false;
  }

  function uniqueAisle(aisles) {
    var seen = {};
    var list = [];
    var i;
    for (i = 0; i < aisles.length; i += 1) {
      if (!aisles[i] || seen[aisles[i]]) continue;
      seen[aisles[i]] = true;
      list.push(aisles[i]);
    }
    return list.length === 1 ? list[0] : '';
  }

  function fuzzyLookupAisle(key, cache) {
    var queryTokens = key.split(' ').filter(Boolean);
    var matches = [];
    var strippedMatches = [];
    var i;
    var catalogKey;
    var catalogTokens;
    var strippedCatalog;
    var aisle;
    var produceAisles = [];

    if (!queryTokens.length) return '';

    for (i = 0; i < cache.keys.length; i += 1) {
      catalogKey = cache.keys[i];
      aisle = cache.index[catalogKey];
      catalogTokens = catalogKey.split(' ');
      strippedCatalog = stripLookupModifiers(catalogKey);
      if (catalogNameFitsQuery(queryTokens, catalogTokens)) {
        matches.push(aisle);
        if (aisle === 'produce') produceAisles.push(aisle);
      }
      if (strippedCatalog && strippedCatalog === key) {
        strippedMatches.push(aisle);
      }
    }

    aisle = uniqueAisle(strippedMatches);
    if (aisle) return aisle;

    aisle = uniqueAisle(matches);
    if (aisle) return aisle;

    // Bare herb/veg names like "basil" can hit both fresh produce and dried spices.
    if (
      produceAisles.length &&
      !/\b(dried|ground|powder|paste|canned|frozen)\b/.test(key)
    ) {
      return 'produce';
    }
    return '';
  }

  function lookupAisle(name, aisleByIngredient) {
    var cache;
    var key;
    var stripped;
    var aisle;
    if (!name || !aisleByIngredient) return '';

    cache = buildAisleIndex(aisleByIngredient);
    key = stripQuantityFromName(name);
    if (!key) return '';

    aisle = lookupExactOrVariant(key, cache.index);
    if (aisle) return aisle;

    stripped = stripLookupModifiers(key);
    if (stripped && stripped !== key) {
      aisle = lookupExactOrVariant(stripped, cache.index);
      if (aisle) return aisle;
    }

    aisle = fuzzyLookupAisle(key, cache);
    if (aisle) return aisle;
    if (stripped && stripped !== key) {
      aisle = fuzzyLookupAisle(stripped, cache);
      if (aisle) return aisle;
    }
    return '';
  }

  function splitOnDelimiters(name) {
    return String(name || '')
      .split(/\s*(?:,|;|\n|\band\b)\s*/i)
      .map(function (part) {
        return part.trim();
      })
      .filter(Boolean);
  }

  function greedySplitKnownItems(name, aisleByIngredient) {
    var rawTokens = String(name || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    var parts = [];
    var i = 0;
    var len;
    var phrase;
    var matched;

    if (rawTokens.length < 2) return null;

    while (i < rawTokens.length) {
      matched = '';
      for (len = rawTokens.length - i; len >= 1; len -= 1) {
        phrase = rawTokens.slice(i, i + len).join(' ');
        if (lookupAisle(phrase, aisleByIngredient)) {
          matched = phrase;
          break;
        }
      }
      if (!matched) return null;
      parts.push(matched);
      i += matched.split(/\s+/).length;
    }

    return parts.length >= 2 ? parts : null;
  }

  function splitManualGroceryItems(name, aisleByIngredient) {
    var delimited;
    var andParts;
    var greedy;
    var i;
    name = String(name || '').trim();
    if (!name) return [];

    delimited = String(name)
      .split(/\s*(?:,|;|\n)\s*/)
      .map(function (part) {
        return part.trim();
      })
      .filter(Boolean);
    if (delimited.length >= 2) return delimited;

    if (lookupAisle(name, aisleByIngredient || {})) return [name];

    andParts = splitOnDelimiters(name);
    if (andParts.length >= 2) {
      for (i = 0; i < andParts.length; i += 1) {
        if (!lookupAisle(andParts[i], aisleByIngredient || {})) {
          andParts = [];
          break;
        }
      }
      if (andParts.length >= 2) return andParts;
    }

    greedy = greedySplitKnownItems(name, aisleByIngredient || {});
    if (greedy) return greedy;
    return [name];
  }

  function inferAisle(name, aisleByIngredient) {
    var aisle = lookupAisle(name, aisleByIngredient);
    var parts;
    var aisles;
    var i;
    if (aisle) return aisle;
    parts = splitManualGroceryItems(name, aisleByIngredient || {});
    if (parts.length < 2) return '';
    aisles = [];
    for (i = 0; i < parts.length; i += 1) {
      aisle = lookupAisle(parts[i], aisleByIngredient);
      if (!aisle) return '';
      aisles.push(aisle);
    }
    return uniqueAisle(aisles);
  }

  function enrichCartAisles(items, aisleByIngredient) {
    if (!aisleByIngredient) return items;
    var changed = false;
    items.forEach(function (item) {
      if (item.aisle && item.aisle !== 'other') return;
      var aisle = inferAisle(item.name, aisleByIngredient);
      if (aisle) {
        item.aisle = aisle;
        changed = true;
      }
    });
    if (changed) saveCart(items);
    return items;
  }

  /** Rank aisles by config/aisle.conf order; unknown sections before "other". */
  function aisleSortRank(aisle, aisleOrder) {
    var a = (aisle || 'other').toLowerCase();
    if (a === 'other' || !a) return 10000;
    if (aisleOrder && aisleOrder.length) {
      var idx = aisleOrder.indexOf(a);
      if (idx !== -1) return idx;
      return 9000 + a.charCodeAt(0);
    }
    return a.localeCompare('other') === 0 ? 10000 : 0;
  }

  function sortItemsForDisplay(items, aisleOrder) {
    aisleOrder = aisleOrder || [];
    return items
      .map(function (item, index) {
        return { item: item, index: index };
      })
      .sort(function (a, b) {
        var aa = a.item.aisle || 'other';
        var ba = b.item.aisle || 'other';
        var ra = aisleSortRank(aa, aisleOrder);
        var rb = aisleSortRank(ba, aisleOrder);
        if (ra !== rb) return ra - rb;
        if (aa !== ba) return aa.localeCompare(ba);
        return (a.item.name || '').localeCompare(b.item.name || '');
      });
  }

  function renderGroceryPage() {
    var root = document.getElementById('grocery-root');
    if (!root) return;

    var aisleOrder = [];
    var aisleByIngredient = {};

    function draw() {
      var items = enrichCartAisles(loadCart(), aisleByIngredient);
      root.innerHTML = '';

      var title = document.createElement('h1');
      title.textContent = 'Grocery';
      root.appendChild(title);

      var sub = document.createElement('p');
      sub.className = 'grocery-sub';
      if (items.length === 0) {
        sub.innerHTML =
          'Nothing here yet. Type an item below, <a href="' +
          planUrl() +
          '">plan</a> a few recipes, or open a recipe and tap <strong>Add recipe to grocery</strong>.';
      } else {
        sub.textContent =
          items.length +
          ' item' +
          (items.length === 1 ? '' : 's') +
          ' · sorted by aisle · tap to check off while shopping · Copy list to paste into a message';
      }
      root.appendChild(sub);

      var addForm = document.createElement('form');
      addForm.className = 'grocery-add-form print:hidden';
      addForm.setAttribute('autocomplete', 'off');
      addForm.innerHTML =
        '<label class="grocery-add-label" for="grocery-add-name">Add item</label>' +
        '<div class="grocery-add-row">' +
        '<input type="text" id="grocery-add-name" class="grocery-add-name" name="name" placeholder="Item name" enterkeyhint="done" required />' +
        '<input type="text" id="grocery-add-qty" class="grocery-add-qty" name="quantity" placeholder="Qty" inputmode="text" />' +
        '<button type="submit" class="grocery-primary">Add</button>' +
        '</div>';
      addForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var nameInput = addForm.querySelector('#grocery-add-name');
        var qtyInput = addForm.querySelector('#grocery-add-qty');
        var name = nameInput ? nameInput.value : '';
        var qty = qtyInput ? qtyInput.value : '';
        var addedCount = addManualItem(name, qty, aisleByIngredient);
        if (!addedCount) {
          toast('Type an item name first');
          if (nameInput) nameInput.focus();
          return;
        }
        if (nameInput) nameInput.value = '';
        if (qtyInput) qtyInput.value = '';
        draw();
        toast(addedCount > 1 ? 'Added ' + addedCount + ' items' : 'Added');
        if (nameInput) nameInput.focus();
      });
      root.appendChild(addForm);

      var actions = document.createElement('div');
      actions.className = 'grocery-actions print:hidden';
      if (items.length) {
        actions.innerHTML =
          '<button type="button" class="grocery-primary" data-act="copy">Copy list</button>' +
          (canSharePlainText()
            ? '<button type="button" data-act="share">Share</button>'
            : '') +
          '<button type="button" data-act="clear-bought">Clear checked</button>' +
          '<button type="button" data-act="clear-all">Clear all</button>';
      }
      actions.innerHTML +=
        '<a href="' +
        planUrl() +
        '" class="grocery-inline-link">← Plan recipes</a>' +
        '<a href="' +
        (basePath() || '') +
        '/index.html" class="grocery-inline-link">Recipes</a>';
      root.appendChild(actions);

      actions.addEventListener('click', function (e) {
        var btn = e.target.closest('button[data-act]');
        if (!btn) return;
        var act = btn.getAttribute('data-act');
        var cart = enrichCartAisles(loadCart(), aisleByIngredient);
        if (act === 'copy') {
          copyListToClipboard(cart, aisleOrder);
        } else if (act === 'share') {
          shareListPlainText(cart, aisleOrder);
        } else if (act === 'clear-bought') {
          saveCart(
            cart.filter(function (item) {
              return !item.bought;
            })
          );
          draw();
          toast('Cleared checked items');
        } else if (act === 'clear-all') {
          if (confirm('Clear the entire grocery list?')) {
            saveCart([]);
            draw();
            toast('Grocery list cleared');
          }
        }
      });

      if (!items.length) {
        var empty = document.createElement('div');
        empty.className = 'grocery-empty';
        empty.innerHTML =
          'Your grocery list is empty.<br><a href="' + planUrl() + '">Select recipes for the week →</a>';
        root.appendChild(empty);
        updateBadges();
        return;
      }

      var sorted = sortItemsForDisplay(items, aisleOrder);
      var listWrap = document.createElement('div');
      listWrap.className = 'grocery-list-wrap';

      var currentAisle = null;
      var ul = null;
      var hasRealAisle = items.some(function (item) {
        return item.aisle && item.aisle !== 'other';
      });

      sorted.forEach(function (entry) {
        var item = entry.item;

        var aisle = item.aisle || 'other';

        if (hasRealAisle && aisle !== currentAisle) {
          currentAisle = aisle;
          var h2 = document.createElement('h2');
          h2.className = 'grocery-aisle-heading';
          h2.textContent = titleCaseAisle(aisle);
          listWrap.appendChild(h2);
          ul = document.createElement('ul');
          ul.className = 'grocery-list';
          listWrap.appendChild(ul);
        } else if (!ul) {
          ul = document.createElement('ul');
          ul.className = 'grocery-list';
          listWrap.appendChild(ul);
        }

        var li = document.createElement('li');
        if (item.bought) li.classList.add('is-bought');

        var cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = !!item.bought;
        cb.setAttribute('aria-label', 'Bought ' + item.name);
        cb.addEventListener('change', function () {
          var cart = loadCart();
          var i;
          for (i = 0; i < cart.length; i += 1) {
            if (cart[i].id === item.id) {
              cart[i].bought = cb.checked;
              saveCart(cart);
              break;
            }
          }
          draw();
        });

        var text = document.createElement('div');
        text.className = 'grocery-item-text';
        var name = document.createElement('span');
        name.className = 'grocery-item-name';
        name.textContent = item.name;
        text.appendChild(name);
        if (item.quantity) {
          var qty = document.createElement('span');
          qty.className = 'grocery-item-qty';
          qty.textContent = item.quantity;
          text.appendChild(qty);
        }

        var remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'grocery-item-remove';
        remove.setAttribute('aria-label', 'Remove ' + item.name);
        remove.textContent = '×';
        remove.addEventListener('click', function () {
          var cart = loadCart().filter(function (c) {
            return c.id !== item.id;
          });
          saveCart(cart);
          draw();
        });

        li.appendChild(cb);
        li.appendChild(text);
        li.appendChild(remove);
        ul.appendChild(li);
      });
      root.appendChild(listWrap);

      updateBadges();
    }

    root.innerHTML = '<p class="grocery-loading">Loading grocery list…</p>';
    loadManifest()
      .then(function (data) {
        aisleOrder = data.aisles || [];
        aisleByIngredient = data.aisleByIngredient || {};
        draw();
      })
      .catch(function () {
        draw();
      });
  }

  var manifestCache = null;

  function loadManifest() {
    if (manifestCache) return Promise.resolve(manifestCache);
    return fetch(manifestUrl())
      .then(function (res) {
        if (!res.ok) throw new Error('manifest ' + res.status);
        return res.json();
      })
      .then(function (data) {
        manifestCache = data;
        return data;
      });
  }

  function chapterLabel(chapter) {
    return CHAPTER_LABELS[chapter] || titleCaseAisle(chapter);
  }

  function renderPlanPage() {
    var root = document.getElementById('plan-root');
    if (!root) return;

    root.innerHTML =
      '<h1>Plan</h1>' +
      '<p class="grocery-sub">Select whole recipes for the week, then add them to your grocery list in one tap.</p>' +
      '<p class="grocery-loading">Loading recipes…</p>';

    loadManifest()
      .then(function (data) {
        drawPlan(root, data);
      })
      .catch(function () {
        root.innerHTML =
          '<h1>Plan</h1>' +
          '<div class="grocery-empty">Could not load the recipe list. Rebuild the site with <code>inject.sh</code>.</div>';
      });
  }

  function drawPlan(root, data) {
    var selected = {};

    function selectedIds() {
      return Object.keys(selected).filter(function (id) {
        return selected[id];
      });
    }

    function redraw() {
      var ids = selectedIds();
      root.innerHTML = '';

      var title = document.createElement('h1');
      title.textContent = 'Plan';
      root.appendChild(title);

      var sub = document.createElement('p');
      sub.className = 'grocery-sub';
      sub.textContent =
        'Select whole recipes for the week, then add them to your grocery list in one tap. Composed recipes expand into their ingredients.';
      root.appendChild(sub);

      var toolbar = document.createElement('div');
      toolbar.className = 'plan-toolbar print:hidden';
      toolbar.innerHTML =
        '<button type="button" data-plan="all">Select all</button>' +
        '<button type="button" data-plan="none">Clear selection</button>' +
        '<a href="' +
        groceryUrl() +
        '" class="grocery-inline-link">View grocery →</a>';
      root.appendChild(toolbar);

      var byChapter = {};
      (data.chapters || []).forEach(function (ch) {
        byChapter[ch] = [];
      });
      (data.recipes || []).forEach(function (recipe) {
        if (!byChapter[recipe.chapter]) byChapter[recipe.chapter] = [];
        byChapter[recipe.chapter].push(recipe);
      });

      Object.keys(byChapter)
        .sort()
        .forEach(function (chapter) {
          var recipes = byChapter[chapter];
          if (!recipes.length) return;

          var section = document.createElement('section');
          section.className = 'plan-chapter';

          var h2 = document.createElement('h2');
          h2.className = 'plan-chapter-title';
          h2.textContent = chapterLabel(chapter);
          section.appendChild(h2);

          var ul = document.createElement('ul');
          ul.className = 'plan-recipe-list';

          recipes.forEach(function (recipe) {
            var li = document.createElement('li');
            li.className = 'plan-recipe-li';
            if (selected[recipe.id]) li.classList.add('is-selected');

            var cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = !!selected[recipe.id];
            cb.setAttribute('aria-label', 'Select ' + recipe.title);
            cb.addEventListener('click', function (e) {
              e.stopPropagation();
            });
            cb.addEventListener('change', function () {
              selected[recipe.id] = cb.checked;
              redraw();
            });

            var body = document.createElement('div');
            body.className = 'plan-recipe-body';

            var name = document.createElement('span');
            name.className = 'plan-recipe-name';
            name.textContent = recipe.title;
            body.appendChild(name);

            var meta = document.createElement('span');
            meta.className = 'plan-recipe-meta';
            var metaParts = [
              (recipe.ingredientCount || (recipe.ingredients && recipe.ingredients.length) || 0) +
                ' ingredients'
            ];
            if (recipe.nutrition && recipe.nutrition.perServing && recipe.nutrition.perServing.kcal != null) {
              metaParts.push(Math.round(recipe.nutrition.perServing.kcal) + ' kcal/serving');
            }
            meta.textContent = metaParts.join(' · ');
            body.appendChild(meta);

            var open = document.createElement('a');
            open.href = recipe.href;
            open.className = 'plan-recipe-open';
            open.textContent = 'View';
            open.addEventListener('click', function (e) {
              e.stopPropagation();
            });

            li.appendChild(cb);
            li.appendChild(body);
            li.appendChild(open);
            li.addEventListener('click', function (e) {
              if (e.target === cb || e.target === open) return;
              cb.checked = !cb.checked;
              cb.dispatchEvent(new Event('change'));
            });
            ul.appendChild(li);
          });

          section.appendChild(ul);
          root.appendChild(section);
        });

      var bar = document.createElement('div');
      bar.className = 'plan-sticky-bar print:hidden';
      var count = ids.length;
      bar.innerHTML =
        '<span class="plan-sticky-count">' +
        (count === 0
          ? 'Select recipes for the week'
          : count + ' recipe' + (count === 1 ? '' : 's') + ' selected') +
        '</span>' +
        '<button type="button" class="grocery-primary" data-plan="add"' +
        (count === 0 ? ' disabled' : '') +
        '>Add to grocery</button>';
      root.appendChild(bar);

      toolbar.addEventListener('click', function (e) {
        var btn = e.target.closest('button[data-plan]');
        if (!btn) return;
        var act = btn.getAttribute('data-plan');
        if (act === 'all') {
          (data.recipes || []).forEach(function (r) {
            selected[r.id] = true;
          });
          redraw();
        } else if (act === 'none') {
          selected = {};
          redraw();
        }
      });

      bar.addEventListener('click', function (e) {
        var btn = e.target.closest('button[data-plan="add"]');
        if (!btn || btn.disabled) return;
        addSelectedRecipes();
      });
    }

    function addSelectedRecipes() {
      var ids = selectedIds();
      var recipeMap = {};
      (data.recipes || []).forEach(function (r) {
        recipeMap[r.id] = r;
      });

      var batch = [];
      var recipeCount = 0;
      ids.forEach(function (id) {
        var recipe = recipeMap[id];
        if (!recipe || !recipe.ingredients || !recipe.ingredients.length) return;
        recipeCount += 1;
        recipe.ingredients.forEach(function (ing) {
          batch.push(
            cartItemFromIngredient(ing, {
              title: recipe.title,
              path: recipe.href,
              id: recipe.id
            })
          );
        });
      });

      if (!batch.length) {
        toast('No ingredients found for the selected recipes');
        return;
      }

      var result = appendItemsToCart(batch);
      if (result.added === 0) {
        toast('Those recipes are already on your grocery list');
      } else {
        toast(
          'Added ' +
            recipeCount +
            ' recipe' +
            (recipeCount === 1 ? '' : 's') +
            ' (' +
            result.added +
            ' items) · open Grocery'
        );
      }
    }

    redraw();
  }

  function init() {
    ensureNavLink();
    if (document.getElementById('plan-root')) {
      renderPlanPage();
    } else if (document.getElementById('grocery-root')) {
      renderGroceryPage();
    } else if (/\/recipe\//.test(window.location.pathname)) {
      enhanceRecipePage();
    }
    updateBadges();
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      lookupAisle: lookupAisle,
      inferAisle: inferAisle,
      splitManualGroceryItems: splitManualGroceryItems,
      normalizeIngredientName: normalizeIngredientName,
      normalizeLookupName: normalizeLookupName
    };
  }

  if (typeof document === 'undefined') return;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
