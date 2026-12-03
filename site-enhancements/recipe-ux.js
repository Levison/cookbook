/**
 * Recipe page UX for CookCLI static builds:
 * - Tap/click a highlighted ingredient badge to reveal its amount
 * - Tap/click a step to open cooking mode at that step
 */
(function () {
  'use strict';

  var POPOVER_ID = 'ingredient-amount-popover';
  var POPOVER_MS = 2800;

  function isRecipePage() {
    return /\/recipe\//.test(window.location.pathname || '');
  }

  function loadCookingModeData() {
    var el = document.getElementById('cooking-mode-data');
    if (!el) return null;
    try {
      return JSON.parse(el.textContent);
    } catch (e) {
      return null;
    }
  }

  function normalizeName(name) {
    return String(name || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
  }

  function formatIngredientAmount(ing) {
    if (!ing) return '';
    var qty = [ing.quantity, ing.unit].filter(Boolean).join(' ').trim();
    if (ing.note) {
      qty = qty ? qty + ' (' + ing.note + ')' : '(' + ing.note + ')';
    }
    return qty;
  }

  function parseMiseAmount(text, ingredientName) {
    var raw = String(text || '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/,\s*$/, '');
    var colon = raw.indexOf(':');
    if (colon === -1) return null;
    var name = normalizeName(raw.slice(0, colon));
    if (name !== normalizeName(ingredientName)) return null;
    return raw.slice(colon + 1).trim().replace(/,\s*$/, '');
  }

  function amountFromStepMise(badge) {
    var name = badge.textContent;
    var stepLi = badge.closest('li');
    if (stepLi) {
      var mise = stepLi.querySelector('.border-l-2.border-orange-300, .step-refs');
      if (mise) {
        var spans = mise.querySelectorAll('span.inline-block, span');
        var i;
        for (i = 0; i < spans.length; i += 1) {
          var amount = parseMiseAmount(spans[i].textContent, name);
          if (amount) return amount;
        }
      }
    }

    var cookingCard = badge.closest('.cooking-card');
    if (cookingCard) {
      var cookingMise = cookingCard.querySelector('.cooking-step-ingredients');
      if (cookingMise) {
        var kids = cookingMise.querySelectorAll('span');
        var j;
        for (j = 0; j < kids.length; j += 1) {
          var amt = parseMiseAmount(kids[j].textContent, name);
          if (amt) return amt;
        }
      }
    }

    return null;
  }

  function amountFromCookingData(ingredientName) {
    var data = loadCookingModeData();
    if (!data || !data.sections) return null;
    var want = normalizeName(ingredientName);
    var found = '';
    data.sections.forEach(function (section) {
      (section.ingredients || []).forEach(function (ing) {
        if (normalizeName(ing.name) === want) {
          found = formatIngredientAmount(ing) || found;
        }
      });
      (section.steps || section.items || []).forEach(function (step) {
        if (step.type && step.type !== 'step') return;
        (step.ingredients || []).forEach(function (ing) {
          if (normalizeName(ing.name) === want) {
            found = formatIngredientAmount(ing) || found;
          }
        });
      });
    });
    return found || null;
  }

  function amountFromSidebar(ingredientName) {
    var want = normalizeName(ingredientName);
    var lists = document.querySelectorAll('.ingredient-list, ul');
    var i;
    for (i = 0; i < lists.length; i += 1) {
      var lis = lists[i].querySelectorAll(':scope > li');
      var j;
      for (j = 0; j < lis.length; j += 1) {
        var li = lis[j];
        var nameEl = li.querySelector('span.font-medium, a.font-medium');
        if (!nameEl) continue;
        if (normalizeName(nameEl.textContent) !== want) continue;
        var qtyEl = li.querySelector(
          'span.row-value, span.text-orange-700, span[class*="text-orange"]'
        );
        if (qtyEl && qtyEl !== nameEl) {
          return qtyEl.textContent.replace(/\s+/g, ' ').trim();
        }
      }
    }
    return null;
  }

  function resolveIngredientAmount(badge) {
    return (
      amountFromStepMise(badge) ||
      amountFromCookingData(badge.textContent) ||
      amountFromSidebar(badge.textContent) ||
      ''
    );
  }

  function hideAmountPopover() {
    var el = document.getElementById(POPOVER_ID);
    if (el) el.remove();
    clearTimeout(hideAmountPopover._t);
  }

  function showAmountPopover(badge, amount) {
    hideAmountPopover();

    var pop = document.createElement('div');
    pop.id = POPOVER_ID;
    pop.className = 'ingredient-amount-popover';
    pop.setAttribute('role', 'status');

    var name = badge.textContent.replace(/\s+/g, ' ').trim();
    if (amount) {
      pop.innerHTML =
        '<span class="ingredient-amount-name"></span>' +
        '<span class="ingredient-amount-qty"></span>';
      pop.querySelector('.ingredient-amount-name').textContent = name;
      pop.querySelector('.ingredient-amount-qty').textContent = amount;
    } else {
      pop.textContent = 'No amount listed for ' + name;
      pop.classList.add('is-empty');
    }

    document.body.appendChild(pop);

    var rect = badge.getBoundingClientRect();
    var popRect = pop.getBoundingClientRect();
    var left = rect.left + rect.width / 2 - popRect.width / 2;
    var top = rect.top + window.scrollY - popRect.height - 10;
    if (left < 8) left = 8;
    if (left + popRect.width > window.innerWidth - 8) {
      left = window.innerWidth - popRect.width - 8;
    }
    if (top < window.scrollY + 8) {
      top = rect.bottom + window.scrollY + 10;
      pop.classList.add('is-below');
    }
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(top) + 'px';
    pop.classList.add('is-visible');

    hideAmountPopover._t = setTimeout(hideAmountPopover, POPOVER_MS);
  }

  function enhanceIngredientBadges() {
    document.addEventListener(
      'click',
      function (e) {
        var badge = e.target.closest('.ingredient-badge');
        if (!badge) {
          if (!e.target.closest('#' + POPOVER_ID)) hideAmountPopover();
          return;
        }

        // Recipe-reference badges are links — let navigation win.
        if (badge.tagName === 'A' || badge.closest('a')) return;

        e.preventDefault();
        e.stopPropagation();
        showAmountPopover(badge, resolveIngredientAmount(badge));
      },
      true
    );
  }

  function findStepLists() {
    var lists = [];
    document.querySelectorAll('.md\\:col-span-2 ol, ol.step-list').forEach(function (ol) {
      lists.push(ol);
    });
    return lists;
  }

  function collectPlayableSteps() {
    var steps = [];
    findStepLists().forEach(function (ol) {
      ol.querySelectorAll(':scope > li').forEach(function (li) {
        if (!li.querySelector('.step-number')) return;
        steps.push(li);
      });
    });
    return steps;
  }

  /** Card index in cooking-mode carousel for the Nth step (0-based among steps). */
  function cookingCardIndexForStep(stepIndex) {
    var data = loadCookingModeData();
    if (!data || !data.sections) return null;

    var cardIndex = 0;
    var seen = 0;
    var i;
    for (i = 0; i < data.sections.length; i += 1) {
      var section = data.sections[i];
      var sectionName = section.name || (data.sections.length > 1 ? 'Main' : null);
      var steps = section.steps || [];
      // Match cookcli 0.33 buildCards: section card when ingredients or name.
      if ((section.ingredients && section.ingredients.length > 0) || sectionName) {
        cardIndex += 1;
      }
      var j;
      for (j = 0; j < steps.length; j += 1) {
        if (seen === stepIndex) return cardIndex;
        cardIndex += 1;
        seen += 1;
      }
    }
    return null;
  }

  function navigateCookingModeTo(cardIndex) {
    if (!cardIndex || cardIndex < 1) return;
    var i;
    // Prefer clicking the peeking "next" card (CookCLI's own handler) so we
    // do not synthesize ArrowDown events that trip keyboard-shortcuts.js,
    // and so cooking-mode's private currentIndex stays in sync.
    for (i = 0; i < cardIndex; i += 1) {
      var next = document.querySelector('#cooking-overlay .cooking-card.next');
      if (!next) break;
      next.click();
    }
  }

  function startCookingAtStep(stepIndex) {
    if (typeof window.startCookingMode !== 'function') return;

    var cardIndex = cookingCardIndexForStep(stepIndex);
    hideAmountPopover();
    window.startCookingMode();

    if (cardIndex == null || cardIndex < 1) return;

    var overlay = document.getElementById('cooking-overlay');
    if (!overlay) return;

    // Jump while hidden + without card transitions so the first visible frame
    // is the requested step (not a scroll through earlier mise/section cards).
    overlay.style.visibility = 'hidden';
    overlay.classList.add('recipe-ux-jumping');
    navigateCookingModeTo(cardIndex);
    void overlay.offsetHeight;
    overlay.classList.remove('recipe-ux-jumping');
    overlay.style.visibility = '';
  }

  function enhanceStepPlayback() {
    var steps = collectPlayableSteps();
    if (!steps.length) return;

    steps.forEach(function (li, index) {
      li.classList.add('recipe-step-playable');
      li.setAttribute('title', 'Play from this step');
      if (!li.hasAttribute('tabindex')) li.setAttribute('tabindex', '0');
      li.setAttribute('role', 'button');
      li.setAttribute(
        'aria-label',
        'Play recipe from step ' + ((li.querySelector('.step-number') || {}).textContent || index + 1)
      );

      li.addEventListener('click', function (e) {
        if (e.target.closest('.ingredient-badge, .timer-badge, a, button, input, label')) {
          return;
        }
        e.preventDefault();
        startCookingAtStep(index);
      });

      li.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        if (e.target !== li) return;
        e.preventDefault();
        startCookingAtStep(index);
      });
    });
  }

  function init() {
    if (!isRecipePage()) return;
    enhanceIngredientBadges();
    enhanceStepPlayback();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
