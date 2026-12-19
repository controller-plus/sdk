@:keep
class Footballer {
	public final id:String;
	public var name:String;
	public final team:Int; // 0 attacks the right goal, 1 the left goal
	public var x:Float;
	public var y:Float;
	public var fx:Float; // facing, unit vector
	public var fy:Float = 0;
	public var mx:Float = 0; // wanted movement, -1...1
	public var my:Float = 0;
	public var sprint:Bool = false;
	public var kicks:Int = 0; // kicks that touched the ball
	public var presses:Int = 0; // kick presses received, even when the ball was out of reach
	public var present:Bool = true;

	public function new(id:String, name:String, team:Int, x:Float, y:Float) {
		this.id = id;
		this.name = name;
		this.team = team;
		this.x = x;
		this.y = y;
		fx = team == 0 ? 1 : -1;
	}
}
