/*! Prove with ProvenOwl. https://provenowl.web.app/developers/prove
 * OwlProve.request({ want: ['human','unique','age18'], scope: 'signup', nonce }) -> Promise<token>
 * Check the token on your server: POST https://asli-api.vjprakashpandey.workers.dev/api/prove/verify {"token","site","nonce"}
 */
(function () {
  var ORIGIN = 'https://provenowl.web.app';
  function rnd() { var a = new Uint8Array(16); crypto.getRandomValues(a); return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  function url(o, nonce, ret) {
    return ORIGIN + '/prove?site=' + encodeURIComponent(location.origin) + '&want=' + encodeURIComponent((o.want || ['human']).join(',')) +
      '&nonce=' + encodeURIComponent(nonce) + '&scope=' + encodeURIComponent(o.scope || '') + (ret ? '&return=' + encodeURIComponent(ret) : '');
  }
  window.OwlProve = {
    /** Opens a small ProvenOwl window; resolves with a signed proof for this site. */
    request: function (o) {
      o = o || {};
      var nonce = o.nonce || rnd();
      return new Promise(function (resolve, reject) {
        var w = window.open(url(o, nonce), 'owlprove', 'width=460,height=700');
        if (!w) { location.href = url(o, nonce, o.returnUrl || location.href.split('#')[0]); return; }
        var timer;
        function done(fn, v) { removeEventListener('message', on); clearInterval(timer); fn(v); }
        function on(e) {
          if (e.origin !== ORIGIN || !e.data || e.data.type !== 'owl-proof') return;
          if (e.data.token) done(resolve, e.data.token); else done(reject, new Error(e.data.error || 'cancelled'));
        }
        addEventListener('message', on);
        timer = setInterval(function () { if (w.closed) setTimeout(function () { done(reject, new Error('closed')); }, 300); }, 500);
      });
    },
    /** After a redirect (no popups): returns the proof from the URL, if there is one, and removes it. */
    fromRedirect: function () {
      var m = location.hash.match(/owlproof=([^&]+)/);
      if (!m) return null;
      history.replaceState(null, '', location.pathname + location.search);
      return decodeURIComponent(m[1]);
    }
  };
})();
