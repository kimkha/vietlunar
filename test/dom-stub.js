"use strict";

const fs = require("fs");
const vm = require("vm");
const path = require("path");

const PROJECT_ROOT = path.join(__dirname, "..");
const SRC_ROOT = path.join(PROJECT_ROOT, "src");

class ClassList {
	constructor(node) {
		this.node = node;
	}
	get names() {
		return (this.node.className || "").split(" ").filter(Boolean);
	}
	add(name) {
		const names = this.names;
		if (!names.includes(name)) {
			names.push(name);
		}
		this.node.className = names.join(" ");
	}
	remove(name) {
		this.node.className = this.names.filter((n) => n !== name).join(" ");
	}
	contains(name) {
		return this.names.includes(name);
	}
}

class StubNode {
	constructor(tag) {
		this.tagName = (tag || "").toUpperCase();
		this.children = [];
		this.className = "";
		this.dataset = {};
		this.parentNode = null;
		this.title = "";
		this.type = "";
		this.disabled = false;
		this.colSpan = 0;
		this.value = "";
		this.placeholder = "";
		this.maxLength = 0;
		this.classList = new ClassList(this);
		this.listeners = {};
		this.ownText = "";
	}

	get isFragment() {
		return this.tagName === "";
	}

	get textContent() {
		return this.children.length > 0
			? this.children.map((child) => child.textContent).join("")
			: this.ownText;
	}

	set textContent(value) {
		this.ownText = String(value);
		this.children = [];
	}

	append(...nodes) {
		for (const node of nodes) {
			if (node.isFragment) {
				for (const child of node.children) {
					child.parentNode = this;
					this.children.push(child);
				}
				node.children = [];
			} else {
				node.parentNode = this;
				this.children.push(node);
			}
		}
	}

	replaceChildren(...nodes) {
		this.children = [];
		this.ownText = "";
		this.append(...nodes);
	}

	addEventListener(type, handler) {
		this.listeners[type] = handler;
	}

	dispatch(type, target) {
		const handler = this.listeners[type];
		if (!handler) {
			throw new Error("stub: no listener for " + type);
		}
		handler({ target: target, currentTarget: this });
	}

	querySelector(selector) {
		return getDescendants(this).find((node) => matchesSelector(node, selector)) || null;
	}

	querySelectorAll(selector) {
		return getDescendants(this).filter((node) => matchesSelector(node, selector));
	}
}

function getDescendants(root) {
	const found = [];
	const walk = (node) => {
		for (const child of node.children) {
			found.push(child);
			walk(child);
		}
	};
	walk(root);
	return found;
}

function matchesSelector(node, selector) {
	const attribute = /^([a-z]+)?\[data-([a-zA-Z]+)="([^"]*)"\]$/.exec(selector);
	if (attribute) {
		const tagMatches = !attribute[1] || node.tagName === attribute[1].toUpperCase();
		return tagMatches && String(node.dataset[attribute[2]]) === attribute[3];
	}
	const className = /^\.([\w-]+)$/.exec(selector);
	if (className) {
		return node.classList.contains(className[1]);
	}
	const tag = /^([a-z]+)$/.exec(selector);
	if (tag) {
		return node.tagName === tag[1].toUpperCase();
	}
	throw new Error("stub: unsupported selector " + selector);
}

function serialize(node) {
	if (node.isFragment) {
		return node.children.map(serialize).join("");
	}
	const tag = node.tagName.toLowerCase();
	const attributes = [];
	if (node.className) {
		attributes.push(`class="${node.className}"`);
	}
	for (const [key, value] of Object.entries(node.dataset)) {
		attributes.push(`data-${key}="${value}"`);
	}
	if (node.title) {
		attributes.push(`title="${node.title}"`);
	}
	if (node.colSpan) {
		attributes.push(`colspan="${node.colSpan}"`);
	}
	if (node.disabled) {
		attributes.push("disabled");
	}
	const open = attributes.length > 0 ? `<${tag} ${attributes.join(" ")}>` : `<${tag}>`;
	const inner = node.children.length > 0 ? node.children.map(serialize).join("") : node.ownText;
	return `${open}${inner}</${tag}>`;
}

function createFrozenDate(year, monthIndex, day) {
	const frozen = new Date(year, monthIndex, day, 12, 0, 0);
	return class FrozenDate extends Date {
		constructor(...args) {
			if (args.length === 0) {
				super(frozen.getTime());
			} else {
				super(...args);
			}
		}
		static now() {
			return frozen.getTime();
		}
	};
}

function createPopupEnv(options) {
	const today = (options && options.today) || [2026, 8, 1];
	const scripts = (options && options.scripts) || { amlich: "amlich.js", popup: "popup.js" };

	const context = vm.createContext({
		console,
		Date: createFrozenDate(today[0], today[1], today[2]),
		Math,
		JSON,
		WeakMap,
		Map,
		Set,
		Array,
		Object,
		String,
		Number,
		RegExp,
		parseInt,
		parseFloat,
		isNaN,
	});

	const run = (file) => {
		const full = path.isAbsolute(file) ? file : path.join(SRC_ROOT, file);
		vm.runInContext(fs.readFileSync(full, "utf8"), context, { filename: file });
	};

	run(scripts.amlich);

	const content = new StubNode("div");
	const dayinfo = new StubNode("div");
	const personal = new StubNode("div");
	const holidays = new StubNode("div");
	const picker = new StubNode("div");
	const alerts = [];
	const confirms = [];
	let confirmAnswer = true;
	const openedWindows = [];
	const documentListeners = {};
	let printCalls = 0;
	const storage = (options && options.storage) || {
		personalDays: (options && options.personalDays) || []
	};
	if (!Array.isArray(storage.personalDays)) {
		storage.personalDays = [];
	}

	const elementsById = {
		content: content,
		dayinfo: dayinfo,
		personal: personal,
		holidays: holidays,
		picker: picker
	};

	context.document = {
		createElement: (tag) => new StubNode(tag),
		createDocumentFragment: () => new StubNode(""),
		getElementById: (id) => elementsById[id] || null,
		querySelector: (selector) => content.querySelector(selector),
		addEventListener: (type, handler) => { documentListeners[type] = handler; },
	};
	context.window = {
		document: context.document,
		alert: (message) => alerts.push(message),
		confirm: (message) => {
			confirms.push(message);
			return confirmAnswer;
		},
		open: (url) => openedWindows.push(url),
		print: () => { printCalls += 1; },
	};
	context.chrome = {
		runtime: {},
		storage: {
			sync: {
				get(_keys, cb) {
					cb({ personalDays: storage.personalDays.map((item) => Object.assign({}, item)) });
				},
				set(items, cb) {
					if (storage.failWrite) {
						context.chrome.runtime.lastError = { message: "Quota exceeded" };
						cb?.();
						delete context.chrome.runtime.lastError;
						return;
					}
					if (Object.prototype.hasOwnProperty.call(items, "personalDays")) {
						storage.personalDays = Array.from(items.personalDays, (item) => Object.assign({}, item));
					}
					if (cb) {
						cb();
					}
				}
			}
		}
	};
	context.alert = context.window.alert;
	context.confirm = context.window.confirm;

	run(scripts.popup);
	context.window.onload();

	const getDayCells = () => content.querySelectorAll('td[data-action="day-info"]');
	const getButton = (action) => content.querySelectorAll("button").find((b) => b.dataset.action === action);
	const getHolidayRows = () => holidays.querySelectorAll('li[data-action="holiday-jump"]');
	const getMonthLabel = () => content.querySelector(".tenthang-thang").textContent;
	const getYearLabel = () => content.querySelector(".tenthang-nam").textContent;
	const getPickerCells = () => picker.querySelectorAll(".hop-o");
	const getPickerButton = (action) => picker.querySelectorAll("button").find((b) => b.dataset.action === action);

	return {
		content,
		dayinfo,
		personal,
		holidays,
		picker,
		alerts,
		confirms,
		setConfirm: (answer) => { confirmAnswer = answer; },
		openedWindows,
		getPrintCalls: () => printCalls,

		getMonthLabel,
		getYearLabel,
		getMonthTitle: () => `${getMonthLabel()} ${getYearLabel()}`,
		getDayCells,
		getButtons: () => content.querySelectorAll("button"),
		getButton,
		getSolarText: (cell) => cell.children[0].textContent,
		getLunarText: (cell) => cell.children[1].textContent,
		getSelectedCells: () => content.querySelectorAll(".chon"),
		getInfoText: (className) => {
			const node = dayinfo.querySelector("." + className);
			return node ? node.textContent : null;
		},
		getInfoValues: () => dayinfo.querySelectorAll("dd").map((dd) => dd.textContent),
		getInfoLabels: () => dayinfo.querySelectorAll("dt").map((dt) => dt.textContent),
		getGioChips: () => dayinfo.querySelectorAll(".gio").map((span) => span.textContent),

		getHolidayTitle: () => {
			const node = holidays.querySelector(".le-dau");
			return node ? node.textContent : null;
		},
		getHolidayRows,
		getHolidays: () =>
			getHolidayRows().map((row) => {
				const [dow, solar] = row.querySelector(".le-duong").textContent.split(" ");
				return {
					dow,
					solar,
					lunar: row.querySelector(".le-am").textContent,
					name: row.querySelector(".le-ten").textContent,
					major: row.querySelector(".le-ten").classList.contains("le-chinh"),
					countdown: row.querySelector(".le-con") ? row.querySelector(".le-con").textContent : null,
				};
			}),
		clickHoliday: (name) => {
			const row = getHolidayRows().find((r) => r.querySelector(".le-ten").textContent === name);
			if (!row) {
				throw new Error("no holiday row for " + name);
			}
			holidays.dispatch("click", row);
			return row;
		},

		getPersonalTitle: () => {
			const node = personal.querySelector(".nho-ten");
			return node ? node.textContent : null;
		},
		getPersonalAddButton: () => personal.querySelectorAll("button").find((b) => b.dataset.action === "nho-them"),
		getPersonalAddLabel: () => {
			const button = personal.querySelectorAll("button").find((b) => b.dataset.action === "nho-them");
			return button ? button.textContent : null;
		},
		getPersonalRows: () => personal.querySelectorAll('li[data-action="nho-jump"]'),
		getPersonalDays: () =>
			personal.querySelectorAll('li[data-action="nho-jump"]').map((row) => {
				const [dow, solar] = row.querySelector(".le-duong").textContent.split(" ");
				return {
					dow,
					solar,
					lunar: row.querySelector(".le-am").textContent,
					name: row.querySelector(".le-ten").textContent,
					countdown: row.querySelector(".le-con") ? row.querySelector(".le-con").textContent : null,
				};
			}),
		clickPersonalAdd: () => {
			const button = personal.querySelectorAll("button").find((b) => b.dataset.action === "nho-them");
			if (!button) {
				throw new Error("no personal add button");
			}
			personal.dispatch("click", button);
			return button;
		},
		openPersonalForm: () => {
			const button = personal.querySelectorAll("button").find((b) => b.dataset.action === "nho-them");
			if (!button) {
				throw new Error("no personal add button");
			}
			personal.dispatch("click", button);
			return true;
		},
		clickPersonalRow: (name) => {
			const row = personal.querySelectorAll('li[data-action="nho-jump"]').find((r) => r.querySelector(".le-ten").textContent === name);
			if (!row) {
				throw new Error("no personal row for " + name);
			}
			personal.dispatch("click", row);
			return row;
		},
		clickPersonal: (name) => {
			const row = personal.querySelectorAll('li[data-action="nho-jump"]').find((r) => r.querySelector(".le-ten").textContent === name);
			if (!row) {
				throw new Error("no personal row for " + name);
			}
			personal.dispatch("click", row);
			return true;
		},
		clickPersonalDelete: (name) => {
			const row = personal.querySelectorAll('li[data-action="nho-jump"]').find((r) => r.querySelector(".le-ten").textContent === name);
			if (!row) {
				throw new Error("no personal row for " + name);
			}
			const button = row.querySelector(".nho-xoa");
			if (!button) {
				throw new Error("no delete button for " + name);
			}
			personal.dispatch("click", button);
			return true;
		},
		getPersonalForm: () => {
			const dayNode = picker.querySelector('[data-field="day"]');
			const monthNode = picker.querySelector('[data-field="month"]');
			if (!dayNode || !monthNode) {
				throw new Error("personal form is not open");
			}
			return { day: dayNode.value, month: monthNode.value };
		},
		fillPersonalForm: (fields) => {
			const nameNode = picker.querySelector('[data-field="name"]');
			const dayNode = picker.querySelector('[data-field="day"]');
			const monthNode = picker.querySelector('[data-field="month"]');
			if (!nameNode || !dayNode || !monthNode) {
				throw new Error("personal form is not open");
			}
			if (fields.name != null) {
				nameNode.value = fields.name;
			}
			if (fields.day != null) {
				dayNode.value = String(fields.day);
			}
			if (fields.month != null) {
				monthNode.value = String(fields.month);
			}
		},
		getStoredPersonalDays: () => Array.from(storage.personalDays, (item) => Object.assign({}, item)),
		serializePersonal: () => serialize(personal),

		clickAction: (action) => {
			const button = getButton(action);
			if (!button) {
				throw new Error("no button for action " + action);
			}
			if (button.disabled) {
				return false;
			}
			content.dispatch("click", button);
			return true;
		},
		clickNode: (node) => content.dispatch("click", node),
		openMonthPicker: () => content.dispatch("click", content.querySelector(".tenthang-thang")),
		openYearPicker: () => content.dispatch("click", content.querySelector(".tenthang-nam")),
		isPickerOpen: () => picker.children.length > 0,
		getPickerTitle: () => {
			const node = picker.querySelector(".hop-ten");
			return node ? node.textContent : null;
		},
		getPickerGridClass: () => {
			const grid = picker.querySelector(".hop-luoi");
			return grid ? grid.className : null;
		},
		getPickerCells: () =>
			getPickerCells().map((cell) => ({
				label: cell.textContent,
				disabled: cell.disabled,
				current: cell.classList.contains("chon"),
			})),
		getPickerButton,
		clickPickerAction: (action) => {
			const button = getPickerButton(action);
			if (!button) {
				throw new Error("no picker button for action " + action);
			}
			if (button.disabled) {
				return false;
			}
			picker.dispatch("click", button);
			return true;
		},
		clickPickerCell: (label) => {
			const cell = getPickerCells().find((c) => c.textContent === String(label));
			if (!cell) {
				throw new Error("no picker cell for " + label);
			}
			if (cell.disabled) {
				return false;
			}
			picker.dispatch("click", cell);
			return true;
		},
		clickPickerNode: (node) => picker.dispatch("click", node),
		clickPickerBackdrop: () => picker.dispatch("click", picker),
		pressKey: (key, target) => {
			const handler = documentListeners.keydown;
			if (!handler) {
				throw new Error("stub: no document keydown listener");
			}
			handler({
				key: key,
				target: target || null,
				isComposing: false,
				preventDefault() {}
			});
		},
		clickDay: (solarDay) => {
			const cell = getDayCells().find((c) => c.children[0].textContent === String(solarDay));
			if (!cell) {
				throw new Error("no cell for solar day " + solarDay);
			}
			content.dispatch("click", cell);
			return cell;
		},
		goToMonth: (mm, yy) => {
			for (let guard = 0; guard < 6000; guard++) {
				const currentMonth = Number(getMonthLabel().replace("Tháng ", ""));
				const currentYear = Number(getYearLabel());
				if (currentMonth === mm && currentYear === yy) {
					return true;
				}
				const yearStep = currentYear < yy ? "next-year" : currentYear > yy ? "prev-year" : null;
				const action = yearStep || (currentMonth < mm ? "next-month" : "prev-month");
				const button = getButton(action);
				if (!button || button.disabled) {
					return false;
				}
				content.dispatch("click", button);
			}
			return false;
		},

		serializeContent: () => serialize(content),
		serializeInfo: () => serialize(dayinfo),
		serializeHolidays: () => serialize(holidays),
		serializePicker: () => serialize(picker),
	};
}

module.exports = { createPopupEnv, serialize, StubNode, PROJECT_ROOT };
