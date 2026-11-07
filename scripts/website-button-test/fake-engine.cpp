// Kamu CS2-motor a SZERVERHONLAP gomb próbájához (game-server/plugin/CS2HUN/InfoPanel.cs). Az osztályok a CS2 SDK-ból
// (alliedmodders/hl2sdk, cs2 ág: public/appframework/IAppSystem.h, public/networkstringtabledefs.h), a függvények sorrendje
// szó szerint onnan, a típusok egyszerűsítve. A g++ ugyanúgy (Itanium ABI szerint) rakja ki a függvénytáblát, mint a CS2
// Linuxos szervere, így kiderül, hogy a plugin a jó sorszámú függvényeket hívja-e. Egy rossz sorszámú hívás „ROSSZ:”
// bejegyzést hagy. Fordítás: g++ -shared -fPIC -o libfake-engine.so fake-engine.cpp
#include <cstring>
#include <string>
typedef void* (*CreateInterfaceFn)(const char*, int*);
typedef int TABLEID;
enum InitReturnVal_t { INIT_OK };
struct AppSystemInfo_t {};
enum AppSystemTier_t { T0 };
enum BuildType_t { B0 };
class StringTableInit_t;
class SetStringUserDataRequest_t { public: void* m_pRawData; unsigned int m_cbDataSize; };
class StringUserData_t { public: unsigned int m_cbDataSize; void* m_pRawData; };

class IAppSystem {
public:
	virtual bool Connect( CreateInterfaceFn factory ) = 0;
	virtual void Disconnect() = 0;
	virtual void *QueryInterface( const char *pInterfaceName ) = 0;
	virtual InitReturnVal_t Init() = 0;
	virtual void Shutdown() = 0;
	virtual void PreShutdown() = 0;
	virtual const AppSystemInfo_t* GetDependencies() = 0;
	virtual AppSystemTier_t GetTier() = 0;
	virtual void Reconnect( CreateInterfaceFn factory, const char *pInterfaceName ) = 0;
	virtual bool IsSingleton() = 0;
	virtual BuildType_t	GetBuildType() = 0;
};

class INetworkStringTable {
public:
	virtual					~INetworkStringTable( void ) {};
	virtual const char		*GetTableName( void ) const = 0;
	virtual TABLEID			GetTableId( void ) const = 0;
	virtual int				GetNumStrings( void ) const = 0;
	virtual int				SetTick( int tick, void *unknown ) = 0;
	virtual int				GetTick( void ) = 0;
	virtual bool			ChangedBetweenTicks(int tickA, int tickB ) const = 0;
	virtual int				AddString( bool bIsServer, const char *value, const SetStringUserDataRequest_t* userdata = 0 ) = 0;
	virtual const char		*GetString( int stringNumber ) const = 0;
	virtual bool			SetStringUserData(int stringNumber, const SetStringUserDataRequest_t *userdata, bool bForceOverride) = 0;
	virtual const StringUserData_t* GetStringUserData(int stringNumber) const = 0;
	virtual int				FindStringIndex( char const *string ) = 0;
	virtual void			unk001() = 0;
	virtual void			SetAllowClientSideAddString( bool state ) = 0;
	virtual void			unk003() = 0;
	virtual void			unk004( const char *string ) const = 0;
	virtual void			unk005() = 0;
};

class INetworkStringTableContainer: public IAppSystem {
public:
	virtual					~INetworkStringTableContainer( void ) {};
	virtual INetworkStringTable	*CreateStringTable( StringTableInit_t *initClass ) = 0;
	virtual void				RemoveAllTables( void ) = 0;
	virtual INetworkStringTable	*FindTable( const char *tableName ) const = 0;
	virtual INetworkStringTable	*GetTable( TABLEID stringTable ) const = 0;
	virtual int					GetNumTables( void ) const = 0;
};

static std::string g_calls, g_key, g_data; static int g_server = -1;
#define WRONG(name) { g_calls += "ROSSZ:" name ";"; }

class FakeTable : public INetworkStringTable {
	std::string name;
public:
	FakeTable(const char* n) : name(n) {}
	const char *GetTableName() const override { g_calls += "GetTableName;"; return name.c_str(); }
	TABLEID GetTableId() const override { WRONG("GetTableId"); return 0; }
	int GetNumStrings() const override { WRONG("GetNumStrings"); return 0; }
	int SetTick(int, void*) override { WRONG("SetTick"); return 0; }
	int GetTick() override { WRONG("GetTick"); return 0; }
	bool ChangedBetweenTicks(int, int) const override { WRONG("ChangedBetweenTicks"); return false; }
	int AddString(bool s, const char *v, const SetStringUserDataRequest_t* u) override {
		g_calls += "AddString;"; g_server = s; g_key = v;
		g_data = u ? std::string((const char*)u->m_pRawData, u->m_cbDataSize) : "<null>"; return 3; }
	const char *GetString(int) const override { WRONG("GetString"); return ""; }
	bool SetStringUserData(int, const SetStringUserDataRequest_t*, bool) override { WRONG("SetStringUserData"); return false; }
	const StringUserData_t* GetStringUserData(int) const override { WRONG("GetStringUserData"); return 0; }
	int FindStringIndex(char const*) override { WRONG("FindStringIndex"); return -1; }
	void unk001() override { WRONG("unk001"); }
	void SetAllowClientSideAddString(bool) override { WRONG("SetAllow"); }
	void unk003() override { WRONG("unk003"); }
	void unk004(const char*) const override { WRONG("unk004"); }
	void unk005() override { WRONG("unk005"); }
};

static FakeTable g_info("InfoPanel"), g_other("downloadables");
static bool g_returnOther = false;

class FakeContainer : public INetworkStringTableContainer {
public:
	bool Connect(CreateInterfaceFn) override { WRONG("Connect"); return false; }
	void Disconnect() override { WRONG("Disconnect"); }
	void *QueryInterface(const char*) override { WRONG("QueryInterface"); return 0; }
	InitReturnVal_t Init() override { WRONG("Init"); return INIT_OK; }
	void Shutdown() override { WRONG("Shutdown"); }
	void PreShutdown() override { WRONG("PreShutdown"); }
	const AppSystemInfo_t* GetDependencies() override { WRONG("GetDependencies"); return 0; }
	AppSystemTier_t GetTier() override { WRONG("GetTier"); return T0; }
	void Reconnect(CreateInterfaceFn, const char*) override { WRONG("Reconnect"); }
	bool IsSingleton() override { WRONG("IsSingleton"); return false; }
	BuildType_t GetBuildType() override { WRONG("GetBuildType"); return B0; }
	INetworkStringTable *CreateStringTable(StringTableInit_t*) override { WRONG("CreateStringTable"); return 0; }
	void RemoveAllTables() override { WRONG("RemoveAllTables"); }
	INetworkStringTable *FindTable(const char *n) const override {
		g_calls += std::string("FindTable(") + n + ");";
		if (strcmp(n, "InfoPanel") != 0) return 0;
		return g_returnOther ? (INetworkStringTable*)&g_other : (INetworkStringTable*)&g_info; }
	INetworkStringTable *GetTable(TABLEID) const override { WRONG("GetTable"); return 0; }
	int GetNumTables() const override { WRONG("GetNumTables"); return 0; }
};
static FakeContainer g_container;

extern "C" {
	void* fake_container() { return (INetworkStringTableContainer*)&g_container; }
	void fake_return_other(int v) { g_returnOther = v != 0; }
	void fake_reset() { g_calls.clear(); g_key.clear(); g_data.clear(); g_server = -1; }
	const char* fake_calls() { return g_calls.c_str(); }
	const char* fake_key() { return g_key.c_str(); }
	int fake_data_len() { return (int)g_data.size(); }
	const char* fake_data() { return g_data.c_str(); }
	int fake_server() { return g_server; }
}
