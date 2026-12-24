(function () {
	'use strict';
	/* EN / EL: every [data-en][data-el] node swaps its text; product links and
	 * alt texts swap too. Text only (textContent), never HTML. */
	var KEY = "koulaxizis-lang";
	var toggle = document.getElementById('langToggle');
	var current = 'el';
	function apply(lang, save) {
		current = lang;
		document.documentElement.lang = lang;
		document.title = ('el' === lang) ? "\u039d\u03bf\u03bc\u03b9\u03ba\u03ac \u03c3\u03c4\u03bf\u03b9\u03c7\u03b5\u03af\u03b1 \u03ba\u03b1\u03b9 \u03b1\u03c0\u03cc\u03c1\u03c1\u03b7\u03c4\u03bf" : "Legal notice and privacy";
		toggle.textContent = ('el' === lang) ? 'EN' : 'ΕΛ';
		// The spoken name starts with the visible text (WCAG 2.5.3, axe label-content-name-mismatch).
		toggle.setAttribute('aria-label', toggle.textContent + ': Εναλλαγή γλώσσας / Switch language');
		var nodes = document.querySelectorAll('[data-en][data-el]');
		for (var i = 0; i < nodes.length; i++) {
			nodes[i].textContent = nodes[i].getAttribute('data-' + lang);
		}
		var links = document.querySelectorAll('[data-href-en]');
		for (var j = 0; j < links.length; j++) {
			links[j].setAttribute('href', links[j].getAttribute('data-href-' + lang));
		}
		var imgs = document.querySelectorAll('img[data-alt-el]');
		for (var k = 0; k < imgs.length; k++) {
			if (!imgs[k].hasAttribute('data-alt-en')) { imgs[k].setAttribute('data-alt-en', imgs[k].getAttribute('alt')); }
			imgs[k].setAttribute('alt', imgs[k].getAttribute('data-alt-' + lang));
		}
		// Stored only when the visitor clicks the toggle (ePrivacy art. 5(3)).
		if (save) { try { localStorage.setItem(KEY, lang); } catch (e) { /* blocked storage */ } }
	}
	toggle.addEventListener('click', function () { apply('en' === current ? 'el' : 'en', true); });
	// ?lang=en|el (links from the other sites) wins over the saved choice.
	var start = "el";
	try {
		var saved = localStorage.getItem(KEY);
		if ('el' === saved || 'en' === saved) { start = saved; }
	} catch (e) { /* blocked storage */ }
	var m = /[?&]lang=(en|el)\b/.exec(location.search);
	if (m) { start = m[1]; }
	if (m) {
		var canon = document.querySelector('link[rel="canonical"]');
		if (canon) { canon.setAttribute('href', canon.getAttribute('href').split('?')[0] + '?lang=' + m[1]); }
	}
	if (start !== 'el') { apply(start); }
})();
