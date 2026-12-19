const SDK = globalThis.SDK;

const PLUGIN_CLASS = SDK.Plugins.ControllerPlus_Phones;

PLUGIN_CLASS.Type = class ControllerPlusPhonesType extends SDK.ITypeBase
{
	constructor(sdkPlugin, iObjectType)
	{
		super(sdkPlugin, iObjectType);
	}
};
