package controllerplus;

/** A small typed event list. `add` returns a function that removes the handler. */
class Signal<T> {
	final handlers:Array<T->Void> = [];

	public function new() {}

	public function add(handler:T->Void):() -> Void {
		handlers.push(handler);
		return () -> handlers.remove(handler);
	}

	/** Runs every handler. One that throws does not stop the others; the first error is rethrown afterwards. */
	public function dispatch(value:T):Void {
		var failure:Dynamic = null;
		var failed = false;
		for (h in handlers.copy()) {
			try
				h(value)
			catch (e:Dynamic) {
				if (!failed) {
					failed = true;
					failure = e;
				}
			}
		}
		if (failed)
			throw failure;
	}

	public function count():Int
		return handlers.length;
}
