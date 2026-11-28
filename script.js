const accountMenu = document.getElementById('accountMenu');
const signinBtn = document.getElementById('signinBtn');
const overlay = document.getElementById('overlay');
const modal = document.getElementById('modal');
const modalContent = document.getElementById('modalContent');

signinBtn.addEventListener('click', (event) => {
  event.stopPropagation();
  accountMenu.classList.toggle('open');
});
document.querySelector('.account-close').addEventListener('click', () => accountMenu.classList.remove('open'));
document.addEventListener('click', (event) => {
  if (!accountMenu.contains(event.target) && event.target !== signinBtn) accountMenu.classList.remove('open');
});

const templates = {
  auth: `<h2>Welcome to SV HUB</h2><p>Sign in securely or create a new account.</p><input id="authPhone" type="tel" maxlength="10" placeholder="Mobile number"><input id="authOtp" type="text" maxlength="6" placeholder="Enter OTP (demo)"><button class="modal-action" id="sendOtp">Send secure OTP</button>`,
  help: `<h2>How can we help?</h2><p>Choose an issue or send us a message.</p><input type="text" placeholder="Describe your issue"><button class="modal-action">Contact support</button>`,
  messages: `<h2>Messages</h2><p>Purchase updates and exclusive offers will appear here.</p><button class="modal-action">View all messages</button>`,
  seller: `<h2>Become a seller</h2><p>Start selling through India's next-generation marketplace.</p><input type="text" placeholder="Business name"><input type="text" placeholder="GST / PAN"><button class="modal-action">Start verification</button>`,
  payment: `<h2>Payment safety</h2><p>Every checkout is protected with encrypted payment and fraud monitoring.</p><button class="modal-action">View security details</button>`
};

function openModal(type) {
  modalContent.innerHTML = templates[type] || templates.help;
  overlay.classList.add('open');
  modal.showModal();
  accountMenu.classList.remove('open');
  const sendOtp = document.getElementById('sendOtp');
  if (sendOtp) sendOtp.addEventListener('click', () => {
    const phone = document.getElementById('authPhone').value;
    if (phone.length !== 10) showToast('Enter a valid 10-digit mobile number');
    else showToast('Demo OTP sent securely');
  });
}

document.querySelectorAll('[data-modal]').forEach(button => button.addEventListener('click', () => openModal(button.dataset.modal)));
document.querySelector('.modal-close').addEventListener('click', () => modal.close());
overlay.addEventListener('click', () => modal.close());
modal.addEventListener('close', () => overlay.classList.remove('open'));

document.getElementById('searchForm').addEventListener('submit', (event) => {
  event.preventDefault();
  const value = document.getElementById('searchInput').value.trim();
  showToast(value ? `Searching for “${value}”` : 'Try searching for a product');
});
document.querySelector('.camera').addEventListener('click', () => showToast('Camera visual search ready'));
document.getElementById('aiButton').addEventListener('click', () => openModal('help'));

function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(window.toastTimer);
  window.toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}
