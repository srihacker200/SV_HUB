(async function () {
  const accountMenu = document.getElementById('accountMenu');
  const signinBtn = document.getElementById('signinBtn');
  const overlay = document.getElementById('overlay');
  const modal = document.getElementById('modal');
  const modalContent = document.getElementById('modalContent');
  const api = (path, options = {}) => fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });

  // Firebase browser configuration is public by design. Restrict its API key in Google Cloud,
  // and configure authorized domains in Firebase Authentication settings.
  const firebaseConfig = {
    apiKey: 'AIzaSyDmebZel4uC0AUAwlKdxgVyd0G2ePu9s7I',
    authDomain: 'sv-hub-9a003.firebaseapp.com',
    projectId: 'sv-hub-9a003',
    storageBucket: 'sv-hub-9a003.firebasestorage.app',
    messagingSenderId: '1068681185749',
    appId: '1:1068681185749:web:2b53ac66453482fba2955c',
    measurementId: 'G-LCP9Q2EDBE'
  };

  const [{ initializeApp }, { getAuth, sendSignInLinkToEmail, isSignInWithEmailLink, signInWithEmailLink }] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js')
  ]);
  const firebaseApp = initializeApp(firebaseConfig);
  const firebaseAuth = getAuth(firebaseApp);

  signinBtn.addEventListener('click', event => { event.stopPropagation(); accountMenu.classList.toggle('open'); });
  document.querySelector('.account-close').addEventListener('click', () => accountMenu.classList.remove('open'));
  document.addEventListener('click', event => { if (!accountMenu.contains(event.target) && event.target !== signinBtn) accountMenu.classList.remove('open'); });

  const templates = {
    auth: `<h2>Sign in or create account</h2><p>We’ll email you a secure sign-in link. No password needed.</p><form id="emailSignInForm"><input id="authEmail" type="email" autocomplete="email" required maxlength="254" placeholder="you@example.com"><button class="modal-action" type="submit">Email me a sign-in link</button></form><p id="authStatus" aria-live="polite"></p>`,
    help: `<h2>How can we help?</h2><p>Ask SV, your shopping assistant.</p><div id="chatLog" class="chat-log" aria-live="polite"></div><form id="chatForm"><input id="chatInput" maxlength="1000" required placeholder="Ask about products, orders, returns…"><button class="modal-action" type="submit">Send message</button></form>`,
    messages: `<h2>Messages</h2><p>Sign-in and purchase updates will appear here as marketplace services become available.</p><button class="modal-action" type="button" onclick="window.showSvModal('auth')">Sign in</button>`,
    seller: `<h2>Become a seller</h2><p>Seller onboarding is being prepared. Contact support to register your interest.</p><a href="mailto:hello@svhub.in">Contact support</a>`,
    payment: `<h2>Payment safety</h2><p>Online payment processing is not enabled yet. Never send payment details through chat or email.</p>`
  };
  function openModal(type) {
    modalContent.innerHTML = templates[type] || templates.help;
    overlay.classList.add('open'); modal.showModal(); accountMenu.classList.remove('open');
    const form = document.getElementById('emailSignInForm');
    if (form) form.addEventListener('submit', requestSignInLink);
    const chatForm = document.getElementById('chatForm');
    if (chatForm) chatForm.addEventListener('submit', sendChat);
  }
  window.showSvModal = openModal;

  async function requestSignInLink(event) {
    event.preventDefault();
    const email = document.getElementById('authEmail').value.trim();
    const status = document.getElementById('authStatus');
    try {
      await sendSignInLinkToEmail(firebaseAuth, email, { url: window.location.origin + window.location.pathname, handleCodeInApp: true });
      localStorage.setItem('svHubEmailForSignIn', email);
      status.textContent = 'Check your email for the secure sign-in link.';
    } catch (error) { status.textContent = error.message || 'Unable to send link. Check Firebase authorized domains.'; }
  }

  async function finishEmailLink() {
    if (!isSignInWithEmailLink(firebaseAuth, window.location.href)) return;
    let email = localStorage.getItem('svHubEmailForSignIn');
    if (!email) email = window.prompt('Confirm the email address where you received the sign-in link:');
    if (!email) return;
    try {
      const credential = await signInWithEmailLink(firebaseAuth, email, window.location.href);
      localStorage.removeItem('svHubEmailForSignIn');
      const idToken = await credential.user.getIdToken();
      const response = await api('/api/auth/firebase/session', { method: 'POST', body: JSON.stringify({ idToken }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Sign-in failed.');
      localStorage.setItem('svHubToken', data.token);
      localStorage.setItem('svHubUser', JSON.stringify(data.user));
      history.replaceState({}, document.title, window.location.pathname);
      showToast(`Signed in as ${data.user.email}`); modal.close(); updateSignin();
    } catch (error) { showToast(error.message || 'Could not verify sign-in link.'); }
  }
  finishEmailLink();

  function updateSignin() {
    const user = JSON.parse(localStorage.getItem('svHubUser') || 'null');
    signinBtn.innerHTML = user ? `${user.email.split('@')[0]} <span>⌄</span>` : 'Sign in <span>⌄</span>';
  }
  updateSignin();

  async function sendChat(event) {
    event.preventDefault();
    const input = document.getElementById('chatInput'); const log = document.getElementById('chatLog'); const message = input.value.trim();
    if (!message) return;
    const userLine = document.createElement('p'); userLine.className = 'chat-user'; userLine.textContent = message; log.append(userLine); input.value = '';
    try {
      const response = await api('/api/chat', { method: 'POST', body: JSON.stringify({ message }) });
      const data = await response.json(); const answer = document.createElement('p'); answer.className = 'chat-bot'; answer.textContent = data.reply || data.error; log.append(answer);
    } catch { showToast('Chat is temporarily unavailable.'); }
  }

  document.querySelectorAll('[data-modal]').forEach(button => button.addEventListener('click', () => openModal(button.dataset.modal)));
  document.querySelector('.modal-close').addEventListener('click', () => modal.close());
  overlay.addEventListener('click', () => modal.close());
  modal.addEventListener('close', () => overlay.classList.remove('open'));
  document.getElementById('searchForm').addEventListener('submit', async event => {
    event.preventDefault(); const value = document.getElementById('searchInput').value.trim();
    try {
      const response = await api(`/api/products?q=${encodeURIComponent(value)}`); const data = await response.json();
      if (response.ok && data.products?.length) { renderProducts(data.products); showToast(`${data.products.length} product(s) found`); }
      else showToast(value ? 'No matching products found' : 'Product catalog is loading');
    } catch { showToast('Search is temporarily unavailable'); }
  });
  document.querySelector('.camera').addEventListener('click', () => showToast('Visual search is not enabled yet'));
  document.getElementById('aiButton').addEventListener('click', () => openModal('help'));

  function renderProducts(products) {
    const grid = document.getElementById('productGrid'); grid.replaceChildren();
    for (const product of products) {
      const card = document.createElement('article'); card.className = 'product-card';
      const tag = document.createElement('span'); tag.className = 'tag'; tag.textContent = product.category || 'SV HUB';
      const image = document.createElement('div'); image.className = 'product-image'; image.textContent = product.emoji || '✦';
      const info = document.createElement('div'); info.className = 'product-info';
      const name = document.createElement('p'); name.textContent = product.name;
      const price = document.createElement('div'); const strong = document.createElement('strong'); strong.textContent = `₹${Number(product.price).toLocaleString('en-IN')}`; price.append(strong);
      const note = document.createElement('small'); note.textContent = product.description || 'Explore on SV HUB';
      info.append(name, price, note); card.append(tag, image, info); grid.append(card);
    }
  }
  function showToast(message) {
    const toast = document.getElementById('toast'); toast.textContent = message; toast.classList.add('show');
    clearTimeout(window.toastTimer); window.toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
  }
})().catch(error => {
  console.error('SV HUB frontend initialization failed:', error);
  const toast = document.getElementById('toast');
  if (toast) { toast.textContent = 'Website setup error. Please refresh or contact support.'; toast.classList.add('show'); }
});
