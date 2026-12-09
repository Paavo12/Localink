// info-tips.js – small (i) buttons that open a short explanation popover.
// Load with `defer` BEFORE script.js so window.infoTip exists when the
// dashboard renders. One delegated listener handles every icon, including
// ones inside markup that's re-rendered with innerHTML.
(function () {
  const INFO_TIPS = {
    // ----- Provider registration -----
    'reg.page': {
      title: 'Listing your business',
      body: `Five short steps, and listing is free. The LocalLink team checks every new business before it appears in search, usually within 24–48 hours. You can change everything except your login details later from your dashboard.`
    },
    'reg.step1': {
      title: 'Your login',
      body: `This creates the account you'll sign in with. Use an email address you can open: we send a confirmation link there. Each email can only have one LocalLink account, so use a different one if you already have a customer account.\n\nFull Name, Email, Password (8+ characters) and, on the next step, Business Name are required. Registration won't go through without them.`
    },
    'reg.step2': {
      title: 'What customers see first',
      body: `Your business name and category decide where you appear in search. Pick the category that matches what most customers will book you for.`
    },
    'reg.category': {
      title: 'Choosing a category',
      body: `You can list under one category. Not sure which fits? Below are typical services for each one.`
    },
    'reg.specialization': {
      title: 'Financial specialization',
      body: `Customers can filter Financial Services by specialization, so choose the one that matches your main service.`
    },
    'reg.description': {
      title: 'Writing your description',
      body: `In two to four sentences, say what you do, who you serve, which areas you cover and what makes you different. The free plan allows 500 characters (1,000 on Verified, 5,000 on Premium).`
    },
    'reg.step3': {
      title: 'Where to find you',
      body: `Your address appears on your business page. After you register, drop a pin on the map in your dashboard (Business Profile) so you show up when customers search for businesses near them.`
    },
    'reg.whatsapp': {
      title: 'WhatsApp number',
      body: `Use international format, for example +264 81 234 5678. Your business page gets a "Contact on WhatsApp" button that opens a chat with this number.`
    },
    'reg.step4': {
      title: 'Adding services',
      body: `Each service needs a name, a price in N$ and how long it takes in minutes. A row with any box left empty is skipped. You can add, edit and add photos to services later. The free plan holds 5 services, so start with your most popular ones.\n\nCar rental or accommodation? Skip this step and add each car or room from your dashboard, where you can price per day or night and block dates.`
    },
    'reg.step5': {
      title: 'Opening hours',
      body: `Every day starts at 09:00–17:00, so change these to your real hours. To mark a day as closed, clear both times for that day. Customers see an "Open Now" or "Closed Now" badge based on these hours.`
    },

    // ----- Customer registration -----
    'client.page': {
      title: 'Customer account',
      body: `A free account lets you book services, message businesses, track and cancel your bookings, report a problem and leave reviews. You can request a quote without an account.\n\nWant to list a business instead? Use "List Your Business": business accounts are separate.`
    },

    // ----- Provider dashboard -----
    'dash.plan': {
      title: 'Your plan',
      body: `Free (basic), Verified or Premium. Paid plans move you higher in search and add tools such as visit reports and review replies. Each payment covers one month. Use "Upgrade Plan" to change.`
    },
    'dash.notifications': {
      title: 'Notifications',
      body: `Updates about your account and activity. Click "Mark as read" to clear them.`
    },
    'dash.stat.bookings': { title: 'Bookings', body: `Total bookings clients have made with you.` },
    'dash.stat.reviews': { title: 'Reviews', body: `Total reviews on your business page.` },
    'dash.stat.quotes': { title: 'Quotes', body: `Quote requests you've received, direct and broadcast.` },
    'dash.stat.views': { title: 'Profile Views', body: `How many times customers opened your business page.` },
    'dash.viewsChart': {
      title: 'Views over time',
      body: `Daily views of your business page. Verified shows the last 7 days and Premium the last 30.`
    },
    'dash.visits': {
      title: 'Verified client visits',
      body: `Proof of how many real customers you serve. Keep the check-in QR screen open on a phone or tablet at your counter. After serving someone, ask them to scan it and confirm.\n\nNew clients are first-time visitors. Returning clients have visited before. On Verified and Premium you can download monthly and annual reports.`
    },
    'dash.bookings': {
      title: 'Managing bookings',
      body: `New bookings arrive as Pending. Use the dropdown on each booking to set it to Confirmed when you accept it, Completed after the job, or Cancelled. Use the buttons above to filter by status.`
    },
    'dash.services': {
      title: 'Your services',
      body: `These are what customers can book. Give each one a clear name, price and duration, and add photos. "Mark Unavailable" hides an item from booking without deleting it. Cars and rooms can block dates with "Manage Dates".\n\nPlan limits: 5 items on Free, 15 on Verified, unlimited on Premium.`
    },
    'dash.profile': {
      title: 'Your public profile',
      body: `Edit your name, description, category, address and WhatsApp number, then click "Update Profile". Click the map to pin your exact location so you appear in "Near me" searches.\n\nLogo, cover image and your photo each have their own upload button (images up to 5 MB).`
    },
    'dash.category': {
      title: 'Choosing a category',
      body: `You can list under one category. Not sure which fits? Below are typical services for each one.`
    },
    'dash.hours': {
      title: 'Opening hours',
      body: `Set opening and closing times for each day, or tick "Closed all day". Click "Save Hours". These drive the Open Now / Closed Now badge customers see.`
    },
    'dash.calendar': {
      title: 'Google Calendar',
      body: `Connect once and new bookings are added to your Google Calendar automatically. Cancelled ones are removed. Disconnect at any time.`
    },
    'dash.quotes': {
      title: 'Quote requests',
      body: `Direct requests come from your business page. Broadcast requests go to every verified business in your category, and higher plans receive them first. Reply to the customer by email or phone, then click "Mark as read".`
    },
    'dash.reviews': {
      title: 'Reviews',
      body: `Every review of your business. On Verified and Premium you can reply publicly under a review and edit the reply later. A short, polite reply, especially to a bad review, shows customers you care.`
    },
    'dash.issues': {
      title: 'Reported issues',
      body: `Problems a customer has reported about a booking. The LocalLink team reviews each one, and the decision appears here as a resolution. Status moves from open to investigating, resolved or closed.`
    },
    'dash.portfolio': {
      title: 'Portfolio',
      body: `Photos of your past work for your public page. Add a short title to each, for example "Wedding Decor". Clear, well-lit photos of finished work get the most attention.`
    },

    // ----- Checkout -----
    'checkout.page': {
      title: 'How paying works',
      body: `Pick Verified or Premium to get an invoice with LocalLink's bank details. Pay by bank transfer (EFT) using the invoice number as your reference, then upload your proof of payment. The LocalLink team checks it and switches on your plan for one month.`
    },
    'checkout.invoice': {
      title: 'Your invoice',
      body: `Use the invoice number as your payment reference so the payment can be matched. Upload proof as an image, PDF or document up to 10 MB. Track it under Account → My Invoices.`
    }
  };

  // Keys are the option values used by the category selects.
  const CATEGORY_SERVICE_IDEAS = {
    'Salons': ["Men's haircut", "Women's cut & blow-dry", "Braids / box braids", "Cornrows",
      "Weave or wig installation", "Hair colouring", "Relaxer treatment", "Manicure", "Pedicure",
      "Gel or acrylic nails", "Eyebrow shaping & tint", "Eyelash extensions", "Makeup for events", "Facial", "Massage"],
    'Cleaning': ["Standard home clean", "Deep clean", "Move-in / move-out clean", "Office cleaning",
      "Carpet & rug cleaning", "Couch & upholstery cleaning", "Window cleaning", "After-builders clean",
      "Mattress cleaning", "Car wash & valet"],
    'Car Rental': ["Compact hatchback (e.g. VW Polo Vivo)", "Sedan (e.g. Toyota Corolla)", "Double-cab 4x4 bakkie (e.g. Toyota Hilux)",
      "4x4 with rooftop tent & camping gear", "SUV (e.g. Toyota Fortuner)", "Minibus / 14-seater (e.g. Toyota Quantum)",
      "Single-cab bakkie", "Luxury sedan"],
    'Accommodation': ["Single room", "Standard double room", "Twin room", "Deluxe en-suite room", "Family room",
      "Self-catering flat", "Chalet", "Camping site", "Backpacker dorm bed", "Whole guesthouse"],
    'Plumbing': ["Leak detection & repair", "Burst pipe repair", "Geyser installation", "Geyser repair / element replacement",
      "Blocked drain clearing", "Toilet repair or installation", "Tap & mixer installation", "Bathroom & kitchen plumbing",
      "Water tank installation", "Solar geyser installation"],
    'Electrical': ["Fault finding & repairs", "House wiring / rewiring", "Plug & light installation", "DB board installation or upgrade",
      "Electrical safety inspection", "Solar panel & inverter installation", "Security lights", "Gate motor installation & repair",
      "Electric fence installation", "CCTV installation"],
    'Catering': ["Wedding catering", "Office & corporate lunches", "Braai / spitbraai catering", "Birthday party catering",
      "Finger foods & platters", "Buffet catering", "Cakes & desserts", "Traditional Namibian dishes", "Drinks & bar service", "Weekly meal prep"],
    'Events': ["Event planning & coordination", "Décor & styling", "Tent & marquee hire", "Chair & table hire",
      "Sound system & DJ", "MC services", "Venue hire", "Stage & lighting", "Jumping castle hire", "Wedding planning"],
    'Home Repairs': ["Handyman (per hour)", "Interior & exterior painting", "Tiling", "Ceiling & drywall repair", "Roof leak repair",
      "Door & lock repair", "Cupboard & carpentry work", "Furniture assembly", "Burglar bars & gates (welding)", "Paving", "Gutter installation & cleaning"],
    'Photographer': ["Wedding photography", "Family & portrait shoot", "Graduation photos", "Event photography", "Product photography",
      "Corporate headshots", "Maternity & newborn shoot", "Videography", "Drone photos & video", "Photo editing & printing"],
    'Financial Services': {
      'Cash Loans': ["Short-term cash loan", "Payday loan", "Salary advance"],
      'Microlenders': ["Personal term loan", "Small business loan", "School fees loan"],
      'Insurance': ["Car insurance", "Household contents insurance", "Funeral cover", "Life cover", "Business insurance"],
      'Accounting': ["Monthly bookkeeping", "Individual tax returns", "Company tax & VAT returns", "Payroll",
        "Company registration (BIPA)", "Annual financial statements"],
      'Financial Advice': ["Retirement planning", "Investment advice", "Budgeting & debt advice", "Estate planning"]
    }
  };

  const CATEGORY_LABELS = {
    'Salons': 'Salons & Beauty', 'Cleaning': 'Cleaning Services', 'Car Rental': 'Car Rentals',
    'Accommodation': 'Accommodation', 'Plumbing': 'Plumbing', 'Electrical': 'Electrical',
    'Catering': 'Catering', 'Events': 'Events', 'Home Repairs': 'Home Repairs',
    'Photographer': 'Photographer', 'Financial Services': 'Financial Services'
  };

  const escAttr = (s) => String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  // Returns the button markup so template strings can embed it.
  window.infoTip = function infoTip(key, opts = {}) {
    const tip = INFO_TIPS[key];
    if (!tip) return '';
    // An empty fixed category (e.g. a profile with none saved) falls back to
    // reading the form live.
    const ideas = 'ideas' in opts ? (opts.ideas || 'auto') : null;
    return `<button type="button" class="info-tip" data-tip="${escAttr(key)}"` +
      (ideas ? ` data-ideas="${escAttr(ideas)}"` : '') +
      (opts.fill ? ` data-fill="${escAttr(opts.fill)}"` : '') +
      ` aria-label="More info: ${escAttr(tip.title)}" aria-expanded="false">i</button>`;
  };

  // Static pages mark tip spots with <span data-info-tip="key" data-ideas data-fill>;
  // they're swapped for real buttons once the DOM is ready.
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('span[data-info-tip]').forEach((slot) => {
      const opts = {};
      if (slot.hasAttribute('data-ideas')) opts.ideas = slot.getAttribute('data-ideas');
      if (slot.hasAttribute('data-fill')) opts.fill = slot.getAttribute('data-fill');
      slot.outerHTML = window.infoTip(slot.getAttribute('data-info-tip'), opts);
    });
  });

  // ---------- Ideas ----------
  function liveCategory() {
    const reg = document.getElementById('category');
    if (reg) {
      return { category: reg.value, spec: document.getElementById('financialSpecialization')?.value || '' };
    }
    const cat = document.querySelector('#profileForm select[name="category"]');
    const spec = document.querySelector('#profileForm select[name="financial_specialization"]');
    return { category: cat ? cat.value : '', spec: spec ? spec.value : '' };
  }

  function resolveIdeas(ideasAttr) {
    const live = liveCategory();
    const category = ideasAttr === 'auto' ? live.category : ideasAttr;
    return { category: CATEGORY_SERVICE_IDEAS[category] ? category : '', spec: live.spec };
  }

  function ideasHeading(category) {
    if (category === 'Car Rental') return 'Cars you could list';
    if (category === 'Accommodation') return 'Rooms and units you could list';
    const label = CATEGORY_LABELS[category] || category;
    return `Services you could list as ${/^[AEIOU]/i.test(label) ? 'an' : 'a'} ${label}`;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function pillGroup(items, canFill, groupLabel) {
    const wrap = el('div', 'info-pop__group');
    if (groupLabel) wrap.appendChild(el('div', 'info-pop__group-label', groupLabel));
    const pills = el('div', 'info-pop__pills');
    items.forEach((idea) => {
      const pill = el(canFill ? 'button' : 'span', 'info-pop__idea', idea);
      if (canFill) { pill.type = 'button'; pill.dataset.idea = idea; }
      pills.appendChild(pill);
    });
    wrap.appendChild(pills);
    return wrap;
  }

  function buildIdeas(ideasAttr, canFill) {
    const { category, spec } = resolveIdeas(ideasAttr);
    const section = el('div', 'info-pop__ideas');

    if (!category) {
      section.appendChild(el('p', 'info-pop__heading', 'Choose a category first to see ideas.'));
      Object.keys(CATEGORY_SERVICE_IDEAS).forEach((cat) => {
        const list = CATEGORY_SERVICE_IDEAS[cat];
        const flat = Array.isArray(list) ? list : Object.values(list).flat();
        section.appendChild(pillGroup(flat.slice(0, 3), canFill, CATEGORY_LABELS[cat]));
      });
    } else {
      section.appendChild(el('p', 'info-pop__heading', ideasHeading(category)));
      const list = CATEGORY_SERVICE_IDEAS[category];
      if (Array.isArray(list)) {
        section.appendChild(pillGroup(list, canFill));
      } else if (list[spec]) {
        section.appendChild(pillGroup(list[spec], canFill, spec));
      } else {
        Object.keys(list).forEach((s) => section.appendChild(pillGroup(list[s], canFill, s)));
      }
    }

    if (canFill) section.appendChild(el('p', 'info-pop__hint', 'Tap an idea to use it'));
    return section;
  }

  // ---------- Filling a service name ----------
  function fillTarget(fill) {
    if (fill !== 'register') return document.querySelector(fill);
    const emptyName = () => Array.from(
      document.querySelectorAll('#servicesContainer .service-entry input[placeholder="Service name"]')
    ).find((input) => !input.value.trim());
    let target = emptyName();
    if (!target && typeof window.addServiceField === 'function') {
      window.addServiceField();
      target = emptyName();
    }
    return target;
  }

  function applyIdea(idea, fill) {
    const target = fillTarget(fill);
    if (!target) return;
    target.value = idea;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    const scope = target.closest('.service-entry, form');
    const price = scope && scope.querySelector('[name="price"], input[placeholder^="Price"]');
    (price || target).focus();
  }

  // ---------- Popover ----------
  let openBtn = null;
  let pop = null;
  let popCount = 0;

  function closePop(returnFocus) {
    if (!pop) return;
    const btn = openBtn;
    pop.remove();
    pop = null;
    openBtn = null;
    if (btn) {
      btn.setAttribute('aria-expanded', 'false');
      if (returnFocus && btn.isConnected) btn.focus();
    }
  }

  function position() {
    if (!pop || !openBtn) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 16;
    const sheet = vw < 640;
    pop.classList.toggle('info-pop--sheet', sheet);
    if (sheet) {
      pop.style.cssText = '';
      return;
    }
    const rect = openBtn.getBoundingClientRect();
    const width = Math.min(320, vw - margin * 2);
    pop.style.width = `${width}px`;
    pop.style.maxHeight = '';
    const left = Math.min(Math.max(rect.left + rect.width / 2 - width / 2, margin), vw - margin - width);
    pop.style.left = `${left}px`;

    const height = pop.offsetHeight;
    const below = rect.bottom + 8;
    const above = rect.top - 8 - height;
    if (below + height <= vh - margin || above < margin) {
      const top = Math.max(below, margin);
      pop.style.top = `${top}px`;
      pop.style.maxHeight = `${Math.max(vh - top - margin, 120)}px`;
    } else {
      pop.style.top = `${above}px`;
    }
  }

  function openPop(btn) {
    const tip = INFO_TIPS[btn.dataset.tip];
    if (!tip) return;
    closePop(false);

    const titleId = `info-pop-title-${++popCount}`;
    pop = el('div', 'info-pop');
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-labelledby', titleId);
    pop.tabIndex = -1;
    if (btn.dataset.fill) pop.dataset.fill = btn.dataset.fill;

    const head = el('div', 'info-pop__head');
    const title = el('strong', 'info-pop__title', tip.title);
    title.id = titleId;
    head.appendChild(title);
    const close = el('button', 'info-pop__close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close');
    head.appendChild(close);
    pop.appendChild(head);

    tip.body.split('\n\n').forEach((para) => pop.appendChild(el('p', 'info-pop__body', para)));
    if (btn.dataset.ideas) pop.appendChild(buildIdeas(btn.dataset.ideas, !!btn.dataset.fill));

    document.body.appendChild(pop);
    openBtn = btn;
    btn.setAttribute('aria-expanded', 'true');
    position();
    pop.focus({ preventScroll: true });
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.info-tip');
    if (btn) {
      if (btn === openBtn) closePop(false);
      else openPop(btn);
      return;
    }
    if (!pop) return;
    if (!pop.contains(e.target)) { closePop(false); return; }
    if (e.target.closest('.info-pop__close')) { closePop(true); return; }
    const idea = e.target.closest('.info-pop__idea[data-idea]');
    if (idea && pop.dataset.fill) {
      const fill = pop.dataset.fill;
      closePop(false);
      applyIdea(idea.dataset.idea, fill);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && pop) closePop(true);
  });
  // Scrolling inside the popover itself (e.g. the mobile sheet) keeps it open.
  window.addEventListener('scroll', (e) => {
    if (pop && !(e.target instanceof Node && pop.contains(e.target))) closePop(false);
  }, true);
  window.addEventListener('resize', () => closePop(false));

  window.INFO_TIPS = INFO_TIPS;
  window.CATEGORY_SERVICE_IDEAS = CATEGORY_SERVICE_IDEAS;
})();
