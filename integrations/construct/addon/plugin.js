const SDK = globalThis.SDK;

// Never change the plugin ID: Construct identifies the plugin by it.
const PLUGIN_ID = "ControllerPlus_Phones";

const PLUGIN_CLASS = SDK.Plugins.ControllerPlus_Phones = class ControllerPlusPhonesPlugin extends SDK.IPluginBase
{
	constructor()
	{
		super(PLUGIN_ID);

		SDK.Lang.PushContext("plugins." + PLUGIN_ID.toLowerCase());

		this._info.SetName(globalThis.lang(".name"));
		this._info.SetDescription(globalThis.lang(".description"));
		this._info.SetCategory("platform-specific");
		this._info.SetAuthor("All Blue LLC");
		this._info.SetHelpUrl(globalThis.lang(".help-url"));
		this._info.SetIsSingleGlobal(true);
		this._info.SetRuntimeModuleMainScript("c3runtime/main.js");

		// The page-side script runs on the main thread, so the plugin still works in worker mode.
		this._info.SetDOMSideScripts(["c3runtime/domSide.js"]);

		SDK.Lang.PushContext(".properties");

		this._info.SetProperties([
			new SDK.PluginProperty("text", "game-id", "construct-game"),
			new SDK.PluginProperty("text", "game-name", "Construct game"),
			new SDK.PluginProperty("integer", "max-players", 4),
			new SDK.PluginProperty("text", "relay", "")
		]);

		SDK.Lang.PopContext();		// .properties
		SDK.Lang.PopContext();
	}
};

PLUGIN_CLASS.Register(PLUGIN_ID, PLUGIN_CLASS);
