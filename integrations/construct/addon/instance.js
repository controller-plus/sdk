const SDK = globalThis.SDK;

const PLUGIN_CLASS = SDK.Plugins.ControllerPlus_Phones;

PLUGIN_CLASS.Instance = class ControllerPlusPhonesInstance extends SDK.IInstanceBase
{
	constructor(sdkType, inst)
	{
		super(sdkType, inst);
	}

	Release()
	{
	}

	OnCreate()
	{
	}

	OnPropertyChanged(id, value)
	{
	}

	LoadC2Property(name, valueString)
	{
		return false;		// not handled
	}
};
