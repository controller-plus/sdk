"use strict";

// Runs on the page (main thread), also when the game runs in a Web Worker. It is the only part of this
// plugin that touches the DOM: the QR overlay, and telling the runtime that the page is closing.
{
	const DOM_COMPONENT_ID = "ControllerPlus_Phones";

	const HANDLER_CLASS = class ControllerPlusDOMHandler extends globalThis.DOMHandler
	{
		constructor(iRuntime)
		{
			super(iRuntime, DOM_COMPONENT_ID);
			this._overlay = null;
			this.AddRuntimeMessageHandlers([
				["show-qr", e => this._OnShowQR(e)],
				["hide-qr", () => this._OnHideQR()]
			]);
			// A closed tab never runs the game's own cleanup, so the runtime is told and ends the room.
			globalThis.addEventListener("pagehide", () => this.PostToRuntime("page-hide"));
		}

		_OnShowQR(e)
		{
			this._OnHideQR();
			const png = String(e["png"] || "");
			const link = String(e["joinURL"] || "");
			let href = "";
			try { const u = new URL(link); if (u.protocol === "https:" || u.protocol === "http:") href = u.href; } catch (err) {}
			if (!href || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(png))
				return;
			const size = Math.max(120, Math.min(640, Math.trunc(Number(e["size"])) || 280));
			const box = document.createElement("div");
			box.setAttribute("data-controller-plus", "qr");
			box.style.cssText = "position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:2147483000;" +
				"background:#fff;color:#111;padding:12px;border-radius:8px;text-align:center;font:14px sans-serif;max-width:90vw";
			const img = document.createElement("img");
			img.src = png; img.width = size; img.height = size; img.alt = "Scan to join";
			img.style.cssText = "display:block;image-rendering:pixelated;margin:0 auto";
			const caption = document.createElement("div");
			caption.textContent = "Scan with your phone camera to join";
			const anchor = document.createElement("a");
			anchor.href = href; anchor.textContent = "Open the join page"; anchor.target = "_blank"; anchor.rel = "noopener noreferrer";
			box.append(img, caption, anchor);
			document.body.appendChild(box);
			this._overlay = box;
		}

		_OnHideQR()
		{
			if (this._overlay) this._overlay.remove();
			this._overlay = null;
		}
	};

	globalThis.RuntimeInterface.AddDOMHandlerClass(HANDLER_CLASS);
}
